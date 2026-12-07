export default function HistoryPage() {
  return (
    <div className="page simple-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Матчи</p>
          <h1>История</h1>
        </div>
      </header>
      <section className="empty-state">
        <h2>Матчей пока нет</h2>
        <p>Завершённые игры появятся здесь после запуска игрового движка.</p>
      </section>
    </div>
  );
}
