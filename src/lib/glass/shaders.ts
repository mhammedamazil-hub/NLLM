/**
 * Original optical glass material; no assets or code from the reference pack.
 * A shared procedural environment is the actual transmission texture.
 * Rounded SDF -> circular bevel normal -> Snell refraction at RGB IORs ->
 * thickness traversal -> environment sample + Fresnel/area-light reflection.
 * Text remains a separate DOM layer. See engine.ts for compositing details.
 */
export const VERT = `#version 300 es
precision highp float;
in vec2 aPos;
out vec2 vUv;
void main(){vUv=aPos;gl_Position=vec4(aPos.x*2.-1.,1.-aPos.y*2.,0.,1.);}`;

// High-frequency light boundaries are essential: a uniform/blurred field has
// nothing visibly refractable. Curved blue and warm-gold ribbons give a calm
// version of the reference's bright diagonal strips, not flat grey frosting.
export const BG_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform float uScene;
out vec4 outColor;
void main(){
  vec2 p=vec2(vUv.x*uRes.x/uRes.y,vUv.y);
  float t=uTime*.035;
  vec3 col=vec3(.014,.021,.036);
  float curve=p.y + .23*p.x + .13*sin(p.x*2.5-t) + .023*sin(p.x*5.3+t);
  // An optional amber optical test environment, exposed in Appearance.
  if(uScene>0.5){
    col=vec3(.055,.012,.006);
    float q=p.y+.53*p.x;
    for(int i=0;i<6;i++){
      float d=abs(q-(float(i)*.30-.10)-.012*sin(t+float(i)));
      float line=1.-smoothstep(.016,.021,d);
      float halo=exp(-d*24.);
      col+=vec3(1.,.18,.025)*halo*.24+vec3(1.,.65,.39)*line*.90;
    }
  }else{
    for(int i=0;i<3;i++){
      float shift=float(i)*.43+.12;
      float d=curve-shift;
      vec3 color=i==1 ? vec3(.93,.60,.25) : vec3(.20,.43,.79);
      float fold=exp(-abs(d)*20.);
      float silk=exp(-abs(d-.029)*30.);
      float edge=exp(-abs(d)*330.);
      float modulation=.36+.64*smoothstep(-.3,1.3,p.x+float(i)*.23);
      col+=color*(fold*.15+silk*.20+edge*.50)*modulation;
      col+=vec3(.22,.32,.47)*exp(-abs(d+.10)*9.)*.08;
    }
    float gold=p.y-.80+.17*p.x+.09*sin(p.x*2.8+t*.55);
    col+=vec3(.65,.40,.16)*exp(-abs(gold)*20.)*.12;
    col+=vec3(.80,.53,.25)*exp(-abs(gold)*250.)*.24;
  }
  col*=1.-.22*length(vUv-.5);
  outColor=vec4(col,1.);
}`;
export const BLIT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uBg;
out vec4 outColor;
void main(){outColor=texture(uBg,vec2(vUv.x,1.-vUv.y));}`;

export const GLASS_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uBg;
uniform vec2 uRes;
uniform vec4 uRect;
uniform float uRadius;
uniform float uBevel;
uniform float uIntensity;
uniform float uBlur;
uniform vec4 uTint;
uniform float uHover;
uniform vec2 uMouse;
uniform float uAberration;
uniform float uWave;
uniform float uTime;
uniform float uDpr;
out vec4 outColor;
float sdf(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
vec3 sampleBg(vec2 pixel,float lod){
  vec2 uv=clamp(pixel/uRes,vec2(.002),vec2(.998));
  return textureLod(uBg,vec2(uv.x,1.-uv.y),lod).rgb;
}
void main(){
  vec2 b=uRect.zw*.5;
  vec2 p=vUv*uRect.zw-b;
  float r=min(uRadius,min(b.x,b.y));
  float d=sdf(p,b-vec2(.9*uDpr),max(0.,r-.9*uDpr));
  float aa=max(.7,fwidth(d));
  if(d>aa) discard;
  float bevel=min(uBevel,min(b.x,b.y));
  float edge=clamp(1.+d/max(bevel,1.),0.,1.);
  // Circular lens cross-section. At the rim the normal turns sideways;
  // the center stays clear rather than receiving a grey diffuse coating.
  vec2 grad=normalize(vec2(
    sdf(p+vec2(.5,0.),b,r)-sdf(p-vec2(.5,0.),b,r),
    sdf(p+vec2(0.,.5),b,r)-sdf(p-vec2(0.,.5),b,r))+vec2(.00001));
  float slope=pow(edge,1.65)*.985;
  vec2 world=uRect.xy+vUv*uRect.zw;
  vec2 ripple=vec2(sin(world.y*.012+uTime*.23),cos(world.x*.009-uTime*.17))*uWave;
  vec3 n=normalize(vec3(grad*slope+ripple*(1.-edge),sqrt(max(.015,1.-slope*slope))));
  vec3 view=vec3(0.,0.,-1.);
  float thickness=(14.+28.*sqrt(max(0.,1.-edge*edge)))*uIntensity*uDpr;
  float dispersion=uAberration*.14;
  vec3 rr=refract(view,n,1./(1.50-dispersion));
  vec3 rg=refract(view,n,1./1.50);
  vec3 rb=refract(view,n,1./(1.50+dispersion));
  // Travel to the rear face. Offset is in physical pixels, not UV units.
  vec2 red=world+rr.xy/max(.15,abs(rr.z))*thickness;
  vec2 green=world+rg.xy/max(.15,abs(rg.z))*thickness;
  vec2 blue=world+rb.xy/max(.15,abs(rb.z))*thickness;
  vec3 col=vec3(sampleBg(red,uBlur).r,sampleBg(green,uBlur).g,sampleBg(blue,uBlur).b);
  col=mix(col,uTint.rgb,uTint.a);
  // Absorption: preserve transmission in the center; deepen the rear bevel.
  col*=1.-.24*pow(edge,2.);
  float fres=.04+.96*pow(1.-max(n.z,0.),5.);
  vec3 reflected=sampleBg(world+grad*(28.+edge*45.)*uDpr,1.);
  col=mix(col,reflected+.06,fres*.68);
  // Strip softbox reflections, localized to the bevel (no milky flat face).
  vec3 light=normalize(vec3(-.55,-.85,1.2));
  vec3 h=normalize(light+vec3(0.,0.,1.));
  float softbox=.16+.84*exp(-pow((vUv.x-.14)/.24,2.));
  float spec=pow(max(dot(n,h),0.),100.)*edge*softbox;
  float facing=.5+.5*dot(grad,normalize(vec2(-.6,-1.)));
  float rim=exp(-pow((d+1.15*uDpr)/(1.0*uDpr),2.));
  col+=vec3(.72,.84,1.)*(spec*.38+rim*(.018+.24*pow(facing,3.)*softbox));
  float warm=pow(max(dot(grad,normalize(vec2(.65,1.))),0.),8.);
  col+=vec3(1.,.72,.36)*rim*warm*.19;
  float inner=exp(-pow((d+bevel*.72)/(bevel*.16),2.));
  col+=vec3(.22,.34,.55)*inner*facing*softbox*.028;
  float cursor=exp(-length((world-uMouse)/uDpr)/170.)*uHover;
  col+=vec3(.55,.70,1.)*cursor*pow(edge,4.)*.16;
  outColor=vec4(col,1.-smoothstep(-aa,aa,d));
}`;
