export function Hero() {
  return (
    <header className="hero">
      <h1 className="wordmark">Séance</h1>
      <div className="wordmark-rule" aria-hidden="true" />
      <p className="tagline">Legacy web apps with no API become verified MCP tools</p>
      <p>
        <a href="/records/search">Try the legacy app</a>
        {' · '}
        <a href="/records/create">Create a record</a>
      </p>
    </header>
  );
}
