import dynamic from "next/dynamic";

/**
 * The whole workspace is a client-side application (IndexedDB + WebGL + direct
 * provider calls). It is code-split away from the server shell so the initial
 * HTML stays tiny and nothing browser-only runs during prerender.
 */
const Workspace = dynamic(() => import("@/components/workspace/Workspace"), {
  loading: () => (
    <div className="grid min-h-screen place-items-center text-paper-400">
      <p className="font-display text-lg tracking-wide">Marginalia</p>
    </div>
  ),
});

export default function HomePage() {
  return <Workspace />;
}
