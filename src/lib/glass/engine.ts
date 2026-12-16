/**
 * One WebGL2 renderer, many DOM-layered material canvases.
 *
 * The old renderer painted ALL glass on the page background. Consequently an
 * opaque ancestor or a <dialog>::backdrop hid the shader, and offscreen glass
 * escaped its scroll container. This renderer never paints surfaces globally.
 *
 * 1. Render an original ribbon environment into a texture/FBO (shared).
 * 2. Blit the environment to the wallpaper's 2D canvas.
 * 3. Render each visible optical surface in a scratch viewport and copy that
 *    rectangle directly into the element's 2D canvas. No readPixels/GPU stalls.
 *    Native DOM clipping, stacking and dialog top-layer placement then apply.
 *
 * Only ONE WebGL context is allocated. Text is never rasterized or distorted.
 * This refracts the shared environment, NOT arbitrary DOM text or imagery.
 * DPR <= 1.5; <= 30 fps, adaptive 20 fps on slow devices; static on reduced
 * motion; visibility pause, ResizeObserver invalidation, explicit cleanup.
 */
import { BG_FRAG, BLIT_FRAG, GLASS_FRAG, VERT } from "./shaders";

export interface SurfaceOptions {
  radius: number;
  bevel: number;
  intensity: number;
  blur: number;
  tint: [number, number, number, number];
  aberration: number;
  wave: number;
  clipEl: HTMLElement | null;
}
export const DEFAULT_SURFACE: SurfaceOptions = {
  radius: 22, bevel: 20, intensity: 1.5, blur: .25,
  tint: [.018, .027, .045, .13], aberration: .30, wave: .008, clipEl: null,
};
export interface SurfaceHandle {
  update(options: Partial<SurfaceOptions>): void;
  setHover(value: boolean): void;
  remove(): void;
}
interface Surface extends SurfaceOptions {
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  hover: number;
  target: number;
}
interface Program { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> }

export class GlassEngine {
  private scratch = document.createElement("canvas");
  private gl: WebGL2RenderingContext;
  private wallpaper: HTMLCanvasElement;
  private wallpaperCtx: CanvasRenderingContext2D;
  private programs: Program[] = [];
  private bg!: Program;
  private blit!: Program;
  private material!: Program;
  private texture!: WebGLTexture;
  private fbo!: WebGLFramebuffer;
  private vao!: WebGLVertexArrayObject;
  private vbo!: WebGLBuffer;
  private surfaces = new Set<Surface>();
  private observer: ResizeObserver;
  private frameId = 0;
  private destroyed = false;
  private dirty = true;
  private reduced = false;
  private scene = 0;
  private dpr = 1;
  private width = 1;
  private height = 1;
  private start = performance.now();
  private lastDraw = 0;
  private interval = 1000 / 30;
  private mouse = { x: -1000, y: -1000 };
  private frames = 0;
  private elapsed = 0;
  private onFallback: () => void;

  constructor(wallpaper: HTMLCanvasElement, onFallback: () => void) {
    this.wallpaper = wallpaper;
    this.onFallback = onFallback;
    const gl = this.scratch.getContext("webgl2", {
      alpha: true, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, powerPreference: "low-power",
    });
    const ctx = wallpaper.getContext("2d", { alpha: false });
    if (!gl || !ctx) throw new Error("WebGL2 unavailable; CSS material active.");
    this.gl = gl;
    this.wallpaperCtx = ctx;
    this.observer = new ResizeObserver(() => this.markDirty());
    try { this.setup(); } catch (err) { this.destroy(); throw err; }
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.addEventListener("resize", this.resize);
    window.addEventListener("scroll", this.markDirty, { capture: true, passive: true });
    window.addEventListener("pointermove", this.onPointer, { passive: true });
    document.addEventListener("visibilitychange", this.onVisibility);
    this.scratch.addEventListener("webglcontextlost", this.onLost);
    this.resize();
  }
  private compile(kind: number, code: string) {
    const gl = this.gl;
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, code); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader); gl.deleteShader(shader);
      throw new Error(`Glass shader: ${message}`);
    }
    return shader;
  }
  private program(fragment: string, names: string[]): Program {
    const gl = this.gl;
    const program = gl.createProgram()!;
    const vs = this.compile(gl.VERTEX_SHADER, VERT);
    const fs = this.compile(gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(program, vs); gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "aPos"); gl.linkProgram(program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program); gl.deleteProgram(program);
      throw new Error(`Glass linking: ${message}`);
    }
    const result = { program, uniforms: Object.fromEntries(names.map(n => [n, gl.getUniformLocation(program, n)])) };
    this.programs.push(result);
    return result;
  }
  private setup() {
    const gl = this.gl;
    this.bg = this.program(BG_FRAG, ["uRes", "uTime", "uScene"]);
    this.blit = this.program(BLIT_FRAG, ["uBg"]);
    this.material = this.program(GLASS_FRAG, ["uRes", "uRect", "uBg", "uRadius", "uBevel", "uIntensity", "uBlur", "uTint", "uHover", "uMouse", "uAberration", "uWave", "uTime", "uDpr"]);
    this.vao = gl.createVertexArray()!; this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0,1,0,0,1,1,1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    this.texture = gl.createTexture()!; this.fbo = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
  }
  private resize = () => {
    if (this.destroyed) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 700 ? 1.25 : 1.5);
    this.width = Math.round(window.innerWidth * this.dpr);
    this.height = Math.round(window.innerHeight * this.dpr);
    this.scratch.width = this.wallpaper.width = this.width;
    this.scratch.height = this.wallpaper.height = this.height;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,this.width,this.height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.texture,0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { this.onFallback(); this.destroy(); return; }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    this.markDirty();
  };
  private onPointer = (event: PointerEvent) => {
    this.mouse = { x: event.clientX * this.dpr, y: event.clientY * this.dpr };
    this.markDirty();
  };
  private onVisibility = () => {
    if (document.hidden) this.stop(); else this.markDirty();
  };
  private onLost = (event: Event) => { event.preventDefault(); this.onFallback(); this.destroy(); };
  setReducedMotion(value: boolean) { this.reduced = value; this.markDirty(); }
  setScene(value: "ink" | "amber") { this.scene = value === "amber" ? 1 : 0; this.markDirty(); }
  addSurface(el: HTMLElement, canvas: HTMLCanvasElement, options: Partial<SurfaceOptions>): SurfaceHandle {
    const ctx = canvas.getContext("2d");
    if (!ctx) return { update() {}, setHover() {}, remove() {} };
    const surface: Surface = { ...DEFAULT_SURFACE, ...options, el, canvas, ctx, hover: 0, target: 0 };
    this.surfaces.add(surface); this.observer.observe(el); this.markDirty();
    return {
      update: opts => { Object.assign(surface, opts); this.markDirty(); },
      setHover: value => { surface.target = value ? 1 : 0; this.markDirty(); },
      remove: () => { this.surfaces.delete(surface); this.observer.unobserve(el); this.markDirty(); },
    };
  }
  markDirty = () => { this.dirty = true; this.startLoop(); };
  startLoop() {
    if (this.frameId || this.destroyed || document.hidden) return;
    this.frameId = requestAnimationFrame(this.tick);
  }
  stop() { cancelAnimationFrame(this.frameId); this.frameId = 0; }
  private tick = (now: number) => {
    this.frameId = 0;
    if (this.destroyed || document.hidden) return;
    if ((this.dirty || !this.reduced) && now - this.lastDraw >= this.interval) {
      const started = performance.now();
      try { this.draw(now); } catch { this.onFallback(); this.destroy(); return; }
      this.elapsed += performance.now() - started;
      this.frames++;
      if (this.frames === 60) {
        if (this.elapsed / this.frames > 24) this.interval = 50;
        this.elapsed = 0; this.frames = 0;
      }
      this.lastDraw = now; this.dirty = false;
    }
    if (!this.reduced || this.dirty) this.startLoop();
  };
  private draw(now: number) {
    const gl = this.gl;
    const time = this.reduced ? 0 : (now - this.start) / 1000;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0,0,this.width,this.height);
    gl.useProgram(this.bg.program);
    gl.uniform2f(this.bg.uniforms.uRes,this.width,this.height);
    gl.uniform1f(this.bg.uniforms.uTime,time); gl.uniform1f(this.bg.uniforms.uScene,this.scene);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this.texture); gl.generateMipmap(gl.TEXTURE_2D);
    gl.useProgram(this.blit.program); gl.uniform1i(this.blit.uniforms.uBg,0);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    this.wallpaperCtx.drawImage(this.scratch,0,0);

    const u=this.material.uniforms;
    gl.useProgram(this.material.program); gl.uniform1i(u.uBg,0);
    gl.uniform2f(u.uRes,this.width,this.height); gl.uniform1f(u.uTime,time); gl.uniform1f(u.uDpr,this.dpr);
    gl.uniform2f(u.uMouse,this.mouse.x,this.mouse.y);
    gl.enable(gl.SCISSOR_TEST);
    for (const s of this.surfaces) {
      const rect=s.el.getBoundingClientRect();
      if (!s.el.isConnected || !rect.width || !rect.height || rect.bottom<0 || rect.top>innerHeight || rect.right<0 || rect.left>innerWidth) continue;
      const w=Math.min(this.width,Math.max(1,Math.round(rect.width*this.dpr)));
      const h=Math.min(this.height,Math.max(1,Math.round(rect.height*this.dpr)));
      if(s.canvas.width!==w)s.canvas.width=w;
      if(s.canvas.height!==h)s.canvas.height=h;
      gl.viewport(0,this.height-h,w,h); gl.scissor(0,this.height-h,w,h);
      gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform4f(u.uRect,rect.x*this.dpr,rect.y*this.dpr,rect.width*this.dpr,rect.height*this.dpr);
      gl.uniform1f(u.uRadius,s.radius*this.dpr); gl.uniform1f(u.uBevel,s.bevel*this.dpr);
      gl.uniform1f(u.uIntensity,s.intensity); gl.uniform1f(u.uBlur,s.blur);
      gl.uniform4f(u.uTint,...s.tint); gl.uniform1f(u.uAberration,s.aberration);
      gl.uniform1f(u.uWave,s.wave);
      s.hover=this.reduced?s.target:s.hover+(s.target-s.hover)*.25;
      gl.uniform1f(u.uHover,s.hover);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      s.ctx.clearRect(0,0,w,h);
      s.ctx.drawImage(this.scratch,0,0,w,h,0,0,w,h);
      s.canvas.dataset.rendered="true";
    }
    gl.disable(gl.SCISSOR_TEST);
    this.wallpaper.dataset.frames=String(Number(this.wallpaper.dataset.frames ?? 0)+1);
  }
  destroy() {
    if(this.destroyed)return;
    this.destroyed=true; this.stop(); this.observer.disconnect();
    window.removeEventListener("resize",this.resize);
    window.removeEventListener("scroll",this.markDirty,{capture:true});
    window.removeEventListener("pointermove",this.onPointer);
    document.removeEventListener("visibilitychange",this.onVisibility);
    this.scratch.removeEventListener("webglcontextlost",this.onLost);
    for(const p of this.programs)this.gl.deleteProgram(p.program);
    this.gl.deleteTexture(this.texture); this.gl.deleteFramebuffer(this.fbo);
    this.gl.deleteBuffer(this.vbo); this.gl.deleteVertexArray(this.vao);
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.surfaces.clear();
  }
}
