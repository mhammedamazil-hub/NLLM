/**
 * Optional sample notebook. It is clearly labelled as sample data and contains
 * original explanatory text so users can test chat, citations and artifacts
 * before importing their own material.
 */
import type { Notebook, SourceType } from "./types";

export const SAMPLE_NOTEBOOK: {
  notebook: Omit<Notebook, "id" | "createdAt" | "updatedAt">;
  sources: Array<{ name: string; type: SourceType; text: string }>;
  note: { title: string; content: string };
} = {
  notebook: {
    title: "Sample · How glass bends light",
    description: "Sample notebook with two short original texts on optics, used to try out chat, citations and artifacts.",
    hue: 38,
    sample: true,
  },
  sources: [
    {
      name: "Refraction and Snell's law (sample).txt",
      type: "text",
      text: `Refraction: why light bends

When light passes from one transparent medium into another, its speed changes. Light travels at roughly 300,000 kilometres per second in a vacuum, but only about 200,000 kilometres per second inside ordinary window glass. The ratio between these two speeds is called the refractive index of the material. Air has a refractive index very close to 1.0, water about 1.33, crown glass about 1.52 and diamond about 2.42.

Because the speed changes at the boundary, a beam of light that strikes the surface at an angle also changes direction. This change of direction is refraction. Snell's law describes it precisely: n1 times the sine of the angle of incidence equals n2 times the sine of the angle of refraction, where n1 and n2 are the refractive indices of the two media and both angles are measured from the normal, the imaginary line perpendicular to the surface.

A consequence of Snell's law is total internal reflection. When light travels from a denser medium such as glass toward a less dense medium such as air, there is a critical angle beyond which no light escapes; it is entirely reflected back inside. For crown glass in air the critical angle is about 41 degrees. Optical fibres rely on this effect to guide light over long distances with very little loss.

Dispersion

The refractive index of a material is not exactly the same for every colour. In most glasses, blue light has a slightly higher refractive index than red light, so blue light bends a little more. This dependence of refractive index on wavelength is called dispersion. It is the reason a prism spreads white light into a spectrum, and it is also the cause of chromatic aberration in simple lenses, where coloured fringes appear at high-contrast edges because the different colours do not focus at the same point.

Lens designers reduce chromatic aberration by combining two glasses with different dispersion, a design called an achromatic doublet, first produced commercially in the eighteenth century.`,
    },
    {
      name: "Fresnel reflection and surface highlights (sample).md",
      type: "md",
      text: `# Reflection at a glass surface

Not all of the light that reaches a glass surface passes through it. A fraction is reflected. At normal incidence, looking straight at a pane of clean glass, roughly 4 percent of the light is reflected from each surface, which is why a window still shows a faint image of the room behind you at night.

## The Fresnel effect

The reflected fraction depends strongly on the viewing angle. As the angle between your line of sight and the surface becomes shallower, more light is reflected and less is transmitted. At grazing angles almost all light is reflected, which is why a lake looks like a mirror toward the horizon but transparent near your feet. The equations describing this behaviour were derived by Augustin-Jean Fresnel in the 1820s and are known as the Fresnel equations.

Computer graphics commonly approximates the Fresnel equations with Schlick's approximation: the reflectance is F0 plus (1 minus F0) multiplied by (1 minus cos theta) to the fifth power, where F0 is the reflectance at normal incidence and theta is the angle between the view direction and the surface normal. For glass F0 is about 0.04.

## Specular highlights

A specular highlight is the bright spot that appears where a light source is reflected toward the viewer. On a perfectly smooth surface the highlight is a sharp image of the light; on a rougher surface it is spread into a softer, larger patch. Rendering systems model this with a microfacet distribution: the surface is treated as many tiny mirrors whose orientations are statistically distributed around the average normal. Smoother surfaces have tightly clustered microfacets and therefore small, intense highlights.

## Thickness and absorption

Real glass absorbs a small amount of light as it travels through the material. The thicker the glass, the more it absorbs, which is why the edge of a thick pane looks green while the face looks clear: the light reaching your eye through the edge has travelled through far more material. Iron impurities are responsible for the green tint of ordinary soda-lime glass; low-iron glass is manufactured when a neutral appearance is required.`,
    },
  ],
  note: {
    title: "Why this sample exists",
    content: `This notebook is **sample data** created by Marginalia so you can try the workspace before adding your own sources.

Things to try:

1. Open **Settings** and add your own API key (Gemini has a free tier).
2. Ask the chat: *"Why do thick glass edges look green?"* — the answer should cite the Fresnel source.
3. Generate **Flashcards** or a **Quiz** from the Studio panel.
4. Delete this notebook whenever you like; nothing here is needed by the app.`,
  },
};
