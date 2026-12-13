import {PageIntro, ProjectLink} from '@/components/project/site';
import {repository} from '@/lib/project/config';
import {projectMetadata} from '@/lib/project/metadata';

export const metadata = projectMetadata('/docs/plugin-sdk','Plugin developer SDK','Build and validate a compatible Orbit plugin or declarative package.');

export default function PluginSDK() {
  return <div className="project-frame project-subpage">
    <PageIntro title="Plugin developer SDK" description="Build against Orbit’s versioned plugin contract and validate a local declarative package."/>
    <div className="project-prose project-policy">
      <section><h2>Plugin contracts</h2><p>Give the plugin a unique ID and version, declare its supported platforms and permissions, and implement the capabilities it advertises. Use the existing API version for browse, search, metadata, source resolution, connection tests, and progress reporting.</p></section>
      <section><h2>Local package workflow</h2><p>The Linux beta can load signed declarative packages for the bundled Library adapter. Start from the video shelf example and validate it locally with the SDK’s CLI.</p>
        <pre className="project-code"><code>node scripts/validate-orbit-plugin.mjs examples/orbit-local-video-plugin.json</code></pre>
        <p>Sign packages with Ed25519 and share the public key fingerprint through a trusted channel. Include the plugin license and review permissions on every update.</p></section>
      <section><h2>Distribution format</h2><p>The SDK documents manifests, validation, versioning, catalogue signatures, package integrity, revocations, and permissions. Linux currently installs packages selected through the file picker. Catalogue-based installation is on the roadmap.</p>
        <div className="project-actions"><a className="project-button project-button-outline" href="/docs/plugin-sdk/download">Download the SDK guide</a>
          {repository?.sdk && <ProjectLink href={repository.sdk} className="project-text-link">SDK source on GitHub</ProjectLink>}
          <ProjectLink href="/plugins" className="project-text-link">Current plugin compatibility</ProjectLink></div>
      </section>
    </div>
  </div>;
}
