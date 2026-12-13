import type { ContentListPayload } from '@shared/ipc';

interface AboutPageProps {
  content: ContentListPayload;
}

export function AboutPage({ content }: AboutPageProps) {
  return (
    <section aria-labelledby="about-heading">
      <div className="page-header">
        <h1 id="about-heading">About VerseWall</h1>
        <span className="badge">
          v{content.appVersion} ({content.datasetMeta.set})
        </span>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Text Sources & Attribution</h2>
        <ul>
          {content.sources.map((s) => (
            <li key={s.key}>
              <strong>{s.key}:</strong> {s.text}
            </li>
          ))}
        </ul>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Background Credits</h2>
        <ul>
          {content.backgrounds
            .filter((bg) => bg.builtin)
            .map((bg) => (
              <li key={bg.id}>
                <strong>{bg.id}:</strong> {bg.credit ?? 'No credit listed'}
              </li>
            ))}
        </ul>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Bundled Fonts & Licenses</h2>
        {content.fonts.map((f) => (
          <details key={f.family} style={{ marginBottom: 10 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{f.displayName}</summary>
            <pre
              style={{
                whiteSpace: 'pre-wrap',
                fontSize: 12,
                background: 'var(--surface-sunken)',
                padding: 12,
                borderRadius: 8,
                marginTop: 8,
              }}
            >
              {f.licenseText}
            </pre>
          </details>
        ))}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Open-Source Dependencies</h2>
        <ul>
          {content.dependencyLicenses.map((dep) => (
            <li key={dep.name}>
              {dep.name} {dep.version} — {dep.license}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
