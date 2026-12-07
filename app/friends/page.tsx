import { Search, UserPlus } from "lucide-react";

export default function FriendsPage() {
  return (
    <div className="page simple-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Социальное</p>
          <h1>Друзья</h1>
        </div>
      </header>

      <div className="friends-toolbar">
        <label className="search-field">
          <Search size={18} />
          <input placeholder="Поиск пользователя" aria-label="Поиск пользователя" />
        </label>
        <button className="primary-action compact" type="button">
          <UserPlus size={18} />
          Пригласить
        </button>
      </div>

      <section className="empty-state">
        <span className="empty-icon"><UserPlus size={26} /></span>
        <h2>Список пока пуст</h2>
        <p>Приглашайте друзей из Telegram и собирайте комнату вместе.</p>
      </section>
    </div>
  );
}
