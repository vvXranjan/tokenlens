/** Shown instantly while a page's data loads, so navigation never feels stuck. */
export default function Loading() {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading">
      <div className="sk sk-title" />
      <div className="sk sk-sub" />
      <div className="tiles">
        {Array.from({ length: 6 }, (_, i) => (
          <div className="tile" key={i}>
            <div className="sk sk-label" />
            <div className="sk sk-value" />
          </div>
        ))}
      </div>
      {Array.from({ length: 6 }, (_, i) => (
        <div className="sk sk-row" key={i} />
      ))}
    </div>
  );
}
