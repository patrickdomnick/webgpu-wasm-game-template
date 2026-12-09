import type { LeaderboardEntry } from '../backend';
import { t } from '../i18n';
import { AVATAR_COLORS, type AppStore } from '../store';

export function renderLeaderboardRows(container: HTMLElement, entries: LeaderboardEntry[], outboxCount: number, isCloud: boolean): void {
  container.innerHTML = '';

  if (!isCloud) {
    const note = document.createElement('p');
    note.className = 'sheet-muted';
    note.textContent = t('leaderboard.mockNote');
    container.appendChild(note);
  }

  if (outboxCount > 0) {
    const ob = document.createElement('p');
    ob.className = 'sheet-pill-note';
    ob.textContent = t('leaderboard.outbox', { count: outboxCount });
    container.appendChild(ob);
  }

  if (entries.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'sheet-muted';
    empty.textContent = t('leaderboard.empty');
    container.appendChild(empty);
    return;
  }

  for (const row of entries) {
    const item = document.createElement('div');
    item.className = `lb-row${row.isYou ? ' lb-you' : ''}`;

    const rank = document.createElement('span');
    rank.className = 'lb-rank';
    rank.textContent = `#${row.rank}`;

    const dot = document.createElement('span');
    dot.className = 'lb-dot';
    dot.style.background = row.avatarColor;

    const name = document.createElement('span');
    name.className = 'lb-name';
    name.textContent = row.isYou ? `${row.displayName} (${t('common.you')})` : row.displayName;

    const stars = document.createElement('span');
    stars.className = 'lb-stars';
    stars.textContent = '★'.repeat(Math.max(1, Math.min(3, row.stars)));

    const score = document.createElement('span');
    score.className = 'lb-score';
    score.textContent = String(row.score);

    item.append(rank, dot, name, stars, score);
    container.appendChild(item);
  }
}

export function renderAvatarSwatches(container: HTMLElement, store: AppStore, onPick: (color: string) => void): void {
  container.innerHTML = '';
  for (const color of AVATAR_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch-btn${store.auth.avatarColor === color ? ' is-active' : ''}`;
    btn.style.background = color;
    btn.setAttribute('aria-label', color);
    btn.addEventListener('click', () => onPick(color));
    container.appendChild(btn);
  }
}
