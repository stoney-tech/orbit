import fs from "node:fs";
import path from "node:path";

/**
 * @vitejs/plugin-rsc records every static chunk import in the client-reference
 * asset manifest, including a CSS-module facade. After CSS extraction Rolldown
 * rewrites that import to an empty comment and does not emit the facade, but
 * the manifest still modulepreloads its hashed URL. Drop JavaScript URLs that
 * are not in the client output so the preload matches a file the browser can load.
 */
export function emittedModulePreloads() {
  return {
    name: "orbit:emitted-module-preloads",
    apply: "build",
    enforce: "post",
    closeBundle() {
      if (this.environment?.name !== "client") return;
      const manager = this.environment.config.plugins.find((plugin) => plugin.name === "rsc:minimal")?.api?.manager;
      const manifest = manager?.buildAssetsManifest;
      if (!manifest?.clientReferenceDeps) return;
      const outDir = this.environment.config.build.outDir;
      const removed = [];
      for (const deps of Object.values(manifest.clientReferenceDeps)) {
        if (!Array.isArray(deps.js)) continue;
        deps.js = deps.js.filter((href) => {
          if (typeof href !== "string" || !href.endsWith(".js")) return true;
          const file = path.join(outDir, href.replace(/^\//, ""));
          if (fs.existsSync(file)) return true;
          removed.push(href);
          return false;
        });
      }
      if (removed.length) {
        const names = [...new Set(removed)].map((href) => path.basename(href)).join(", ");
        this.info(`[orbit] omitted ${new Set(removed).size} unemitted modulepreload file${new Set(removed).size === 1 ? "" : "s"}: ${names}`);
      }
    },
  };
}
