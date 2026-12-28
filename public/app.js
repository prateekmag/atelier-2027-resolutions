'use strict';

(() => {
  const SESSION_STORAGE_KEY = 'atelier_2027_guest_v1';
  const AVATAR_TONES = [
    '#c9a25e',
    '#9c89b8',
    '#6ea39f',
    '#c87d6b',
    '#7c94b8',
    '#b59d6d',
    '#8ca07a',
  ];
  const ALLOWED_CATEGORIES = new Set([
    'Growth',
    'Health',
    'Career',
    'Creativity',
    'Travel',
    'Finance',
    'Kindness',
  ]);

  const config = window.ATELIER_CONFIG || {};
  const supabaseClient =
    window.supabase && config.supabaseUrl && config.supabasePublishableKey
      ? window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {
          realtime: {
            params: { eventsPerSecond: 10 },
          },
        })
      : null;

  const state = {
    user: null,
    rawResolutions: [],
    cheersByResolution: new Map(), // resolutionId -> Set<userKey>
    commentsByResolution: new Map(), // resolutionId -> Array<commentRow>
    resolutions: [],
    stats: { totalPosts: 0, uniqueAuthors: 0, totalCheers: 0, totalComments: 0, yourPosts: 0, viewers: 1 },
    filter: 'all',
    search: '',
    sort: 'newest',
    composerCategory: 'Growth',
    editCategory: 'Growth',
    editingId: null,
    deletingId: null,
    activeCommentsResolutionId: null,
    freshIds: new Set(),
    freshCommentIds: new Set(),
    lastFingerprint: '',
    realtimeChannel: null,
    pollTimer: null,
    isSyncing: false,
    presenceKey: `visitor-${Math.random().toString(36).slice(2, 10)}`,
  };

  // Element references
  const el = {
    liveDot: document.getElementById('liveDot'),
    liveStatusText: document.getElementById('liveStatusText'),
    liveViewersCount: document.getElementById('liveViewersCount'),
    headerSignInBtn: document.getElementById('headerSignInBtn'),
    headerUserChip: document.getElementById('headerUserChip'),
    headerAvatar: document.getElementById('headerAvatar'),
    headerUserName: document.getElementById('headerUserName'),
    headerUserEmail: document.getElementById('headerUserEmail'),
    signOutBtn: document.getElementById('signOutBtn'),

    loginCard: document.getElementById('loginCard'),
    loginForm: document.getElementById('loginForm'),
    loginName: document.getElementById('loginName'),
    loginEmail: document.getElementById('loginEmail'),
    loginError: document.getElementById('loginError'),
    loginSubmitBtn: document.getElementById('loginSubmitBtn'),

    composerCard: document.getElementById('composerCard'),
    composerAvatar: document.getElementById('composerAvatar'),
    composerFirstName: document.getElementById('composerFirstName'),
    composerEmailNote: document.getElementById('composerEmailNote'),
    composerForm: document.getElementById('composerForm'),
    composerCategories: document.getElementById('composerCategories'),
    resolutionInput: document.getElementById('resolutionInput'),
    composerError: document.getElementById('composerError'),
    charCount: document.getElementById('charCount'),
    publishBtn: document.getElementById('publishBtn'),

    searchInput: document.getElementById('searchInput'),
    sortSelect: document.getElementById('sortSelect'),
    filterBar: document.getElementById('filterBar'),
    filterMineBtn: document.getElementById('filterMineBtn'),
    resolutionsGrid: document.getElementById('resolutionsGrid'),
    emptyState: document.getElementById('emptyState'),
    emptyTitle: document.getElementById('emptyTitle'),
    emptySubtitle: document.getElementById('emptySubtitle'),
    clearFiltersBtn: document.getElementById('clearFiltersBtn'),

    footerTotalPosts: document.getElementById('footerTotalPosts'),
    footerYourPosts: document.getElementById('footerYourPosts'),
    footerYourPostsLabel: document.getElementById('footerYourPostsLabel'),
    footerAuthors: document.getElementById('footerAuthors'),
    footerCheers: document.getElementById('footerCheers'),
    footerComments: document.getElementById('footerComments'),

    dockTotalPosts: document.getElementById('dockTotalPosts'),
    dockYourPosts: document.getElementById('dockYourPosts'),
    dockAuthors: document.getElementById('dockAuthors'),
    dockActionBtn: document.getElementById('dockActionBtn'),

    editModal: document.getElementById('editModal'),
    editModalClose: document.getElementById('editModalClose'),
    editForm: document.getElementById('editForm'),
    editCategories: document.getElementById('editCategories'),
    editTextarea: document.getElementById('editTextarea'),
    editCharCount: document.getElementById('editCharCount'),
    editError: document.getElementById('editError'),
    editCancelBtn: document.getElementById('editCancelBtn'),
    editSaveBtn: document.getElementById('editSaveBtn'),

    deleteModal: document.getElementById('deleteModal'),
    deleteModalClose: document.getElementById('deleteModalClose'),
    deleteCancelBtn: document.getElementById('deleteCancelBtn'),
    deleteConfirmBtn: document.getElementById('deleteConfirmBtn'),

    commentsModal: document.getElementById('commentsModal'),
    commentsModalKicker: document.getElementById('commentsModalKicker'),
    commentsModalTitle: document.getElementById('commentsModalTitle'),
    commentsModalClose: document.getElementById('commentsModalClose'),
    commentsResolutionPreview: document.getElementById('commentsResolutionPreview'),
    commentsList: document.getElementById('commentsList'),
    commentsEmpty: document.getElementById('commentsEmpty'),
    commentForm: document.getElementById('commentForm'),
    commentInput: document.getElementById('commentInput'),
    commentError: document.getElementById('commentError'),
    commentCharCount: document.getElementById('commentCharCount'),
    commentSubmitBtn: document.getElementById('commentSubmitBtn'),
    commentsSignInPrompt: document.getElementById('commentsSignInPrompt'),
    commentsSignInBtn: document.getElementById('commentsSignInBtn'),

    toastStack: document.getElementById('toastStack'),
  };

  // ---------------------------------------------------------------------------
  // Identity & hashing helpers (raw email NEVER leaves the browser!)
  // ---------------------------------------------------------------------------

  function normalizeEmail(email) {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
  }

  function normalizeName(name) {
    return typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  }

  function getInitials(name) {
    const parts = normalizeName(name).split(' ').filter(Boolean);
    if (parts.length === 0) return '??';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  async function computeAuthorKey(email) {
    const normalized = normalizeEmail(email);
    if (window.crypto && window.crypto.subtle) {
      const encoded = new TextEncoder().encode(normalized);
      const digest = await window.crypto.subtle.digest('SHA-256', encoded);
      return [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 16);
    }
    // Lightweight deterministic fallback for non-HTTPS contexts
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < normalized.length; i += 1) {
      const ch = normalized.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    return (
      (h1 >>> 0).toString(16).padStart(8, '0') +
      (h2 >>> 0).toString(16).padStart(8, '0')
    );
  }

  function getAvatarToneFromKey(authorKey) {
    const num = parseInt((authorKey || '00').slice(0, 2), 16) || 0;
    return AVATAR_TONES[num % AVATAR_TONES.length];
  }

  function loadStoredUser() {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.name && parsed.email && /^[0-9a-f]{16}$/.test(parsed.authorKey)) {
        return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }

  function saveStoredUser(user) {
    try {
      if (user) localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(user));
      else localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }

  // ---------------------------------------------------------------------------
  // Domain derivation
  // ---------------------------------------------------------------------------

  function mapRowToResolution(row) {
    const cheerSet = state.cheersByResolution.get(row.id) || new Set();
    const comments = state.commentsByResolution.get(row.id) || [];
    const myKey = state.user ? state.user.authorKey : '';
    return {
      id: row.id,
      authorName: row.author_name,
      authorInitials: row.author_initials || getInitials(row.author_name),
      authorTone: row.author_tone || getAvatarToneFromKey(row.author_key),
      authorKey: row.author_key,
      category: ALLOWED_CATEGORIES.has(row.category) ? row.category : 'Growth',
      text: row.text,
      createdAt: row.created_at,
      updatedAt: row.updated_at || row.created_at,
      cheers: cheerSet.size,
      commentCount: comments.length,
      isOwn: Boolean(myKey && row.author_key === myKey),
      hasCheered: Boolean(myKey && cheerSet.has(myKey)),
    };
  }

  function recomputeViewModel() {
    state.resolutions = state.rawResolutions
      .map(mapRowToResolution)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const uniqueAuthors = new Set();
    let totalCheers = 0;
    let totalComments = 0;
    let yourPosts = 0;
    for (const item of state.resolutions) {
      uniqueAuthors.add(item.authorKey);
      totalCheers += item.cheers;
      totalComments += item.commentCount;
      if (item.isOwn) yourPosts += 1;
    }

    state.stats = {
      ...state.stats,
      totalPosts: state.resolutions.length,
      uniqueAuthors: uniqueAuthors.size,
      totalCheers,
      totalComments,
      yourPosts,
    };
  }

  function markFresh(id) {
    state.freshIds.add(id);
    setTimeout(() => state.freshIds.delete(id), 1800);
  }

  function markFreshComment(id) {
    state.freshCommentIds.add(id);
    setTimeout(() => state.freshCommentIds.delete(id), 1800);
  }

  function createSvgIcon(pathD, size = 14) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathD);
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.7');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  const HEART_PATH = 'M12 20.5s-7-4.5-9.2-8.7C1.2 8.7 3.1 5 6.8 5c2.1 0 3.7 1.1 5.2 2.8C13.5 6.1 15.1 5 17.2 5c3.7 0 5.6 3.7 4 6.8C19 16 12 20.5 12 20.5z';
  const COMMENT_PATH = 'M21 12a8 8 0 0 1-8 8H5l-2 2v-6a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z';

  // ---------------------------------------------------------------------------
  // UI helpers
  // ---------------------------------------------------------------------------

  function formatRelativeTime(iso) {
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return 'just now';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 12) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return `${diffDay}d ago`;
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function firstName(fullName) {
    return (fullName || '').trim().split(/\s+/)[0] || 'Friend';
  }

  function showError(node, message) {
    node.textContent = message;
    node.classList.remove('hidden');
  }

  function hideError(node) {
    node.textContent = '';
    node.classList.add('hidden');
  }

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';

    const spark = document.createElement('span');
    spark.className = 'toast-spark';
    spark.textContent = '✦';

    const text = document.createElement('span');
    text.textContent = message;

    toast.append(spark, text);
    el.toastStack.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('is-leaving');
      setTimeout(() => toast.remove(), 260);
    }, 3400);
  }

  function updateStatNumber(node, nextValue) {
    const formatted = String(nextValue);
    if (node.textContent !== formatted) {
      node.textContent = formatted;
      node.classList.remove('is-bumped');
      void node.offsetWidth;
      node.classList.add('is-bumped');
    }
  }

  function setLiveState(mode) {
    el.liveDot.classList.remove('is-live', 'is-offline');
    if (mode === 'live') {
      el.liveDot.classList.add('is-live');
      el.liveStatusText.textContent = 'Live';
    } else if (mode === 'offline') {
      el.liveDot.classList.add('is-offline');
      el.liveStatusText.textContent = 'Reconnecting';
    } else {
      el.liveStatusText.textContent = 'Connecting';
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  function renderAuthUI() {
    const signedIn = Boolean(state.user);

    el.headerSignInBtn.classList.toggle('hidden', signedIn);
    el.headerUserChip.classList.toggle('hidden', !signedIn);
    el.loginCard.classList.toggle('hidden', signedIn);
    el.composerCard.classList.toggle('hidden', !signedIn);
    el.filterMineBtn.classList.toggle('hidden', !signedIn);

    if (signedIn) {
      el.headerAvatar.textContent = state.user.initials;
      el.headerAvatar.style.background = state.user.tone;
      el.headerUserName.textContent = state.user.name;
      el.headerUserEmail.textContent = state.user.email;

      el.composerAvatar.textContent = state.user.initials;
      el.composerAvatar.style.background = state.user.tone;
      el.composerFirstName.textContent = firstName(state.user.name);
      el.composerEmailNote.textContent = `Signed in as ${state.user.email}`;

      el.footerYourPostsLabel.textContent = `Your Posts (${firstName(state.user.name)})`;
      el.dockActionBtn.textContent = 'Write resolution';
    } else {
      el.footerYourPostsLabel.textContent = 'Your Posts';
      el.dockActionBtn.textContent = 'Sign in to post';
      if (state.filter === 'mine') {
        state.filter = 'all';
        syncFilterChips();
      }
    }
  }

  function renderStats() {
    updateStatNumber(el.footerTotalPosts, state.stats.totalPosts);
    updateStatNumber(el.footerAuthors, state.stats.uniqueAuthors);
    updateStatNumber(el.footerCheers, state.stats.totalCheers);
    updateStatNumber(el.footerComments, state.stats.totalComments);
    updateStatNumber(el.dockTotalPosts, state.stats.totalPosts);
    updateStatNumber(el.dockAuthors, state.stats.uniqueAuthors);

    if (state.user) {
      updateStatNumber(el.footerYourPosts, state.stats.yourPosts);
      updateStatNumber(el.dockYourPosts, state.stats.yourPosts);
    } else {
      el.footerYourPosts.textContent = '—';
      el.dockYourPosts.textContent = '—';
    }

    el.liveViewersCount.textContent = String(Math.max(1, state.stats.viewers || 1));
  }

  function syncFilterChips() {
    for (const btn of el.filterBar.querySelectorAll('.filter-chip')) {
      const active = btn.dataset.filter === state.filter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
  }

  function syncCategoryPills(container, selected) {
    for (const btn of container.querySelectorAll('.pill')) {
      const active = btn.dataset.category === selected;
      btn.classList.toggle('active', active);
      if (btn.hasAttribute('aria-checked')) {
        btn.setAttribute('aria-checked', String(active));
      }
    }
  }

  function getFilteredResolutions() {
    const query = state.search.trim().toLowerCase();
    const list = state.resolutions.filter((item) => {
      if (state.filter === 'mine' && !item.isOwn) return false;
      if (state.filter !== 'all' && state.filter !== 'mine' && item.category !== state.filter) {
        return false;
      }
      if (query) {
        const hay = `${item.text} ${item.authorName} ${item.category}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (state.sort === 'cheers') {
      return [...list].sort(
        (a, b) => (b.cheers - a.cheers) || (Date.parse(b.createdAt) - Date.parse(a.createdAt))
      );
    }
    return [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  function buildResolutionCard(item) {
    const card = document.createElement('article');
    card.className = 'resolution-card';
    card.dataset.id = item.id;
    if (item.isOwn) card.classList.add('is-own');
    if (state.freshIds.has(item.id)) card.classList.add('is-fresh');

    const top = document.createElement('div');
    top.className = 'card-top';

    const authorBlock = document.createElement('div');
    authorBlock.className = 'author-block';

    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.textContent = item.authorInitials || '??';
    avatar.style.background = item.authorTone || '#dfc084';
    avatar.setAttribute('aria-hidden', 'true');

    const meta = document.createElement('div');
    meta.className = 'author-meta';

    const nameRow = document.createElement('div');
    nameRow.className = 'author-name-row';

    const authorName = document.createElement('span');
    authorName.className = 'author-name';
    authorName.textContent = item.authorName;
    nameRow.appendChild(authorName);

    if (item.isOwn) {
      const badge = document.createElement('span');
      badge.className = 'you-badge';
      badge.textContent = 'You';
      nameRow.appendChild(badge);
    }

    const time = document.createElement('span');
    time.className = 'author-time';
    time.dataset.iso = item.createdAt;
    const edited = item.updatedAt && item.updatedAt !== item.createdAt ? ' · edited' : '';
    time.textContent = `${formatRelativeTime(item.createdAt)}${edited}`;

    meta.append(nameRow, time);
    authorBlock.append(avatar, meta);

    const tag = document.createElement('span');
    tag.className = 'category-tag';
    tag.textContent = item.category;

    top.append(authorBlock, tag);

    const quote = document.createElement('blockquote');
    quote.className = 'resolution-quote';
    quote.textContent = `“${item.text}”`;

    const bottom = document.createElement('div');
    bottom.className = 'card-bottom';

    const engagement = document.createElement('div');
    engagement.className = 'engagement-actions';

    const cheerBtn = document.createElement('button');
    cheerBtn.type = 'button';
    cheerBtn.className = `cheer-btn${item.hasCheered ? ' is-cheered' : ''}`;
    cheerBtn.setAttribute('aria-pressed', String(Boolean(item.hasCheered)));

    if (item.isOwn) {
      cheerBtn.disabled = true;
      cheerBtn.title = 'Likes received from other users';
      cheerBtn.append(createSvgIcon(HEART_PATH, 14));
      const ownLikeLabel = document.createElement('span');
      ownLikeLabel.textContent = item.cheers === 1 ? '1 Like' : `${item.cheers} Likes`;
      cheerBtn.append(ownLikeLabel);
    } else {
      cheerBtn.title = state.user ? (item.hasCheered ? 'Unlike this resolution' : 'Like this resolution') : 'Sign in to like';
      cheerBtn.append(createSvgIcon(HEART_PATH, 14));
      const cheerLabel = document.createElement('span');
      cheerLabel.textContent = item.cheers > 0 ? `${item.cheers}` : 'Like';
      cheerBtn.append(cheerLabel);
      cheerBtn.addEventListener('click', () => handleCheer(item.id));
    }

    const commentBtn = document.createElement('button');
    commentBtn.type = 'button';
    commentBtn.className = `comment-btn${item.commentCount > 0 ? ' has-comments' : ''}`;
    commentBtn.title = 'View all comments';
    commentBtn.append(createSvgIcon(COMMENT_PATH, 14));
    const commentLabel = document.createElement('span');
    if (item.commentCount === 0) commentLabel.textContent = 'Comment';
    else if (item.commentCount === 1) commentLabel.textContent = '1 Comment';
    else commentLabel.textContent = `${item.commentCount} Comments`;
    commentBtn.append(commentLabel);
    commentBtn.addEventListener('click', () => openCommentsModal(item.id));

    engagement.append(cheerBtn, commentBtn);
    bottom.appendChild(engagement);

    if (item.isOwn) {
      const ownerActions = document.createElement('div');
      ownerActions.className = 'owner-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'card-action-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openEditModal(item));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'card-action-btn delete';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => openDeleteModal(item.id));

      ownerActions.append(editBtn, deleteBtn);
      bottom.appendChild(ownerActions);
    }

    card.append(top, quote, bottom);
    return card;
  }

  function renderResolutions() {
    const visible = getFilteredResolutions();
    el.resolutionsGrid.replaceChildren();

    if (visible.length === 0) {
      el.emptyState.classList.remove('hidden');
      if (state.filter === 'mine' && state.user) {
        el.emptyTitle.textContent = 'You have not posted a resolution yet';
        el.emptySubtitle.textContent = 'Inscribe your first promise for 2027 above and watch it appear live.';
      } else {
        el.emptyTitle.textContent = 'No resolutions match your filter';
        el.emptySubtitle.textContent = 'Try clearing your search or share the first resolution under this theme.';
      }
      return;
    }

    el.emptyState.classList.add('hidden');
    const frag = document.createDocumentFragment();
    for (const item of visible) {
      frag.appendChild(buildResolutionCard(item));
    }
    el.resolutionsGrid.appendChild(frag);
  }

  function renderAll() {
    recomputeViewModel();
    renderResolutions();
    renderStats();
    if (state.activeCommentsResolutionId) {
      renderCommentsModalContent();
    }
  }

  function renderCommentsModalContent() {
    const resId = state.activeCommentsResolutionId;
    if (!resId) return;
    const item = state.resolutions.find((r) => r.id === resId);
    if (!item) {
      closeCommentsModal();
      return;
    }

    const comments = [...(state.commentsByResolution.get(resId) || [])].sort(
      (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)
    );

    el.commentsModalKicker.textContent = item.isOwn ? 'Your Resolution' : `${firstName(item.authorName)}'s Resolution`;
    el.commentsModalTitle.textContent =
      comments.length === 1 ? '1 Comment' : `${comments.length} Comments`;

    // Preview card inside modal
    el.commentsResolutionPreview.replaceChildren();
    const row = document.createElement('div');
    row.className = 'preview-author-row';

    const left = document.createElement('div');
    left.className = 'preview-author-left';

    const av = document.createElement('span');
    av.className = 'avatar avatar-sm';
    av.textContent = item.authorInitials;
    av.style.background = item.authorTone;
    av.setAttribute('aria-hidden', 'true');

    const nameEl = document.createElement('span');
    nameEl.className = 'preview-author-name';
    nameEl.textContent = item.authorName;
    left.append(av, nameEl);

    const catTag = document.createElement('span');
    catTag.className = 'category-tag';
    catTag.textContent = item.category;

    row.append(left, catTag);

    const quoteEl = document.createElement('p');
    quoteEl.className = 'preview-quote';
    quoteEl.textContent = `“${item.text}”`;

    el.commentsResolutionPreview.append(row, quoteEl);

    // Comment list
    el.commentsList.replaceChildren();
    if (comments.length === 0) {
      el.commentsEmpty.classList.remove('hidden');
    } else {
      el.commentsEmpty.classList.add('hidden');
      const frag = document.createDocumentFragment();
      const myKey = state.user ? state.user.authorKey : '';

      for (const c of comments) {
        const entry = document.createElement('div');
        entry.className = `comment-item${state.freshCommentIds.has(c.id) ? ' is-fresh' : ''}`;

        const head = document.createElement('div');
        head.className = 'comment-item-head';

        const authorWrap = document.createElement('div');
        authorWrap.className = 'comment-author-wrap';

        const cAv = document.createElement('span');
        cAv.className = 'avatar avatar-sm';
        cAv.textContent = c.author_initials || getInitials(c.author_name);
        cAv.style.background = c.author_tone || getAvatarToneFromKey(c.author_key);
        cAv.setAttribute('aria-hidden', 'true');

        const cName = document.createElement('span');
        cName.className = 'comment-author-name';
        cName.textContent = c.author_name;
        authorWrap.append(cAv, cName);

        const isMine = Boolean(myKey && c.author_key === myKey);
        if (isMine) {
          const badge = document.createElement('span');
          badge.className = 'you-badge';
          badge.textContent = 'You';
          authorWrap.appendChild(badge);
        }

        const cTime = document.createElement('span');
        cTime.className = 'comment-time';
        cTime.dataset.iso = c.created_at;
        cTime.textContent = formatRelativeTime(c.created_at);
        authorWrap.appendChild(cTime);

        head.appendChild(authorWrap);

        if (isMine) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'card-action-btn delete';
          delBtn.textContent = 'Delete';
          delBtn.addEventListener('click', () => handleDeleteComment(c.id, resId));
          head.appendChild(delBtn);
        }

        const body = document.createElement('p');
        body.className = 'comment-body';
        body.textContent = c.text;

        entry.append(head, body);
        frag.appendChild(entry);
      }

      el.commentsList.appendChild(frag);
    }

    // Auth toggle for comment box
    const signedIn = Boolean(state.user);
    el.commentForm.classList.toggle('hidden', !signedIn);
    el.commentsSignInPrompt.classList.toggle('hidden', signedIn);
  }

  // ---------------------------------------------------------------------------
  // Supabase Data & Realtime
  // ---------------------------------------------------------------------------

  function computeSnapshotFingerprint(rawRes, cheersRows, commentsRows) {
    const resKey = rawRes
      .map((r) => `${r.id}:${r.updated_at || r.created_at}`)
      .sort()
      .join('|');
    const cheerKey = cheersRows
      .map((c) => `${c.resolution_id}:${c.user_key}`)
      .sort()
      .join('|');
    const commentKey = commentsRows
      .map((c) => c.id)
      .sort()
      .join('|');
    return `${resKey}#${cheerKey}#${commentKey}`;
  }

  async function fetchInitialData({ silent = false } = {}) {
    if (!supabaseClient || state.isSyncing) return;
    state.isSyncing = true;
    try {
      const [resResult, cheersResult, commentsResult] = await Promise.all([
        supabaseClient
          .from('resolutions')
          .select('id, author_name, author_key, author_initials, author_tone, category, text, created_at, updated_at')
          .order('created_at', { ascending: false }),
        supabaseClient
          .from('resolution_cheers')
          .select('resolution_id, user_key'),
        supabaseClient
          .from('resolution_comments')
          .select('id, resolution_id, author_name, author_key, author_initials, author_tone, text, created_at')
          .order('created_at', { ascending: true }),
      ]);

      if (resResult.error) throw resResult.error;
      if (cheersResult.error) throw cheersResult.error;
      if (commentsResult.error) throw commentsResult.error;

      const nextRes = resResult.data || [];
      const nextCheers = cheersResult.data || [];
      const nextComments = commentsResult.data || [];
      const nextFingerprint = computeSnapshotFingerprint(nextRes, nextCheers, nextComments);

      if (silent && nextFingerprint === state.lastFingerprint) {
        return;
      }

      // Detect newly added resolutions/comments from other browsers during silent sync
      const prevResIds = new Set(state.rawResolutions.map((r) => r.id));
      const prevCommentIds = new Set();
      for (const list of state.commentsByResolution.values()) {
        for (const c of list) prevCommentIds.add(c.id);
      }

      state.rawResolutions = nextRes;

      const cheerMap = new Map();
      for (const row of nextCheers) {
        if (!cheerMap.has(row.resolution_id)) {
          cheerMap.set(row.resolution_id, new Set());
        }
        cheerMap.get(row.resolution_id).add(row.user_key);
      }
      state.cheersByResolution = cheerMap;

      const commentsMap = new Map();
      for (const row of nextComments) {
        if (!commentsMap.has(row.resolution_id)) {
          commentsMap.set(row.resolution_id, []);
        }
        commentsMap.get(row.resolution_id).push(row);
      }
      state.commentsByResolution = commentsMap;

      if (silent && state.lastFingerprint) {
        for (const row of nextRes) {
          if (!prevResIds.has(row.id)) {
            markFresh(row.id);
            if (!state.user || row.author_key !== state.user.authorKey) {
              showToast(`${row.author_name} just shared a resolution`);
            }
          }
        }
        for (const row of nextComments) {
          if (!prevCommentIds.has(row.id)) {
            markFreshComment(row.id);
            if (!state.user || row.author_key !== state.user.authorKey) {
              const targetRes = nextRes.find((r) => r.id === row.resolution_id);
              const label = targetRes
                ? `${row.author_name} commented on ${firstName(targetRes.author_name)}'s resolution`
                : `${row.author_name} posted a comment`;
              showToast(label);
            }
          }
        }
      }

      state.lastFingerprint = nextFingerprint;
      renderAll();
    } finally {
      state.isSyncing = false;
    }
  }

  function broadcastSyncNudge(kind = 'refresh') {
    if (!state.realtimeChannel) return;
    state.realtimeChannel
      .send({
        type: 'broadcast',
        event: 'sync',
        payload: { kind, ts: Date.now() },
      })
      .catch(() => {});
  }

  function startBackgroundSync() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && supabaseClient) {
        fetchInitialData({ silent: true }).catch(() => {});
      }
    }, 4000);
  }

  function connectRealtime() {
    if (!supabaseClient) {
      setLiveState('offline');
      return;
    }

    if (state.realtimeChannel) {
      supabaseClient.removeChannel(state.realtimeChannel);
      state.realtimeChannel = null;
    }

    const channel = supabaseClient.channel('atelier-2027-live', {
      config: {
        presence: { key: state.presenceKey },
        broadcast: { self: false },
      },
    });

    channel
      .on('broadcast', { event: 'sync' }, () => {
        fetchInitialData({ silent: true }).catch(() => {});
      })
      .on('presence', { event: 'sync' }, () => {
        const presenceState = channel.presenceState();
        state.stats.viewers = Math.max(1, Object.keys(presenceState).length);
        renderStats();
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'resolutions' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const row = payload.new;
            const exists = state.rawResolutions.some((r) => r.id === row.id);
            if (!exists) {
              state.rawResolutions.unshift(row);
              markFresh(row.id);
              renderAll();
              if (!state.user || row.author_key !== state.user.authorKey) {
                showToast(`${row.author_name} just shared a resolution`);
              }
            }
          } else if (payload.eventType === 'UPDATE') {
            const row = payload.new;
            const idx = state.rawResolutions.findIndex((r) => r.id === row.id);
            if (idx !== -1) state.rawResolutions[idx] = row;
            else state.rawResolutions.unshift(row);
            markFresh(row.id);
            renderAll();
          } else if (payload.eventType === 'DELETE') {
            const oldId = payload.old && payload.old.id;
            if (oldId) {
              state.rawResolutions = state.rawResolutions.filter((r) => r.id !== oldId);
              state.cheersByResolution.delete(oldId);
              state.commentsByResolution.delete(oldId);
              renderAll();
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'resolution_comments' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const row = payload.new;
            const list = state.commentsByResolution.get(row.resolution_id) || [];
            if (!list.some((c) => c.id === row.id)) {
              list.push(row);
              state.commentsByResolution.set(row.resolution_id, list);
              markFreshComment(row.id);
              renderAll();
              if (!state.user || row.author_key !== state.user.authorKey) {
                const targetRes = state.resolutions.find((r) => r.id === row.resolution_id);
                const label = targetRes
                  ? `${row.author_name} commented on ${firstName(targetRes.authorName)}'s resolution`
                  : `${row.author_name} posted a comment`;
                showToast(label);
              }
              if (state.activeCommentsResolutionId === row.resolution_id) {
                el.commentsList.scrollTop = el.commentsList.scrollHeight;
              }
            }
          } else if (payload.eventType === 'DELETE') {
            const oldId = payload.old && payload.old.id;
            if (oldId) {
              for (const [resId, list] of state.commentsByResolution.entries()) {
                const next = list.filter((c) => c.id !== oldId);
                if (next.length !== list.length) {
                  state.commentsByResolution.set(resId, next);
                  break;
                }
              }
              renderAll();
            } else {
              fetchInitialData().catch(() => {});
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'resolution_cheers' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const { resolution_id: resId, user_key: userKey } = payload.new;
            if (!state.cheersByResolution.has(resId)) {
              state.cheersByResolution.set(resId, new Set());
            }
            state.cheersByResolution.get(resId).add(userKey);
            renderAll();
          } else if (payload.eventType === 'DELETE') {
            const { resolution_id: resId, user_key: userKey } = payload.old || {};
            if (resId && state.cheersByResolution.has(resId)) {
              state.cheersByResolution.get(resId).delete(userKey);
              renderAll();
            } else {
              // Refresh safely if replica identity didn't include composite keys
              fetchInitialData().catch(() => {});
            }
          }
        }
      )
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          setLiveState('live');
          await channel.track({ online_at: new Date().toISOString() });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setLiveState('offline');
        }
      });

    state.realtimeChannel = channel;
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async function bootstrap() {
    state.user = loadStoredUser();
    renderAuthUI();

    if (!supabaseClient) {
      setLiveState('offline');
      showToast('Live database configuration is missing.');
      return;
    }

    try {
      await fetchInitialData();
      connectRealtime();
      startBackgroundSync();
    } catch (err) {
      setLiveState('offline');
      startBackgroundSync();
      showToast(err.message || 'Could not load resolutions.');
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    hideError(el.loginError);

    const name = normalizeName(el.loginName.value);
    const email = normalizeEmail(el.loginEmail.value);

    if (name.length < 2 || name.length > 60) {
      showError(el.loginError, 'Please enter your name (2–60 characters).');
      el.loginName.focus();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      showError(el.loginError, 'Please enter a valid email address.');
      el.loginEmail.focus();
      return;
    }

    el.loginSubmitBtn.disabled = true;
    try {
      const authorKey = await computeAuthorKey(email);
      state.user = {
        name,
        email,
        authorKey,
        initials: getInitials(name),
        tone: getAvatarToneFromKey(authorKey),
      };
      saveStoredUser(state.user);
      renderAuthUI();
      renderAll();
      el.loginForm.reset();
      showToast(`Welcome, ${firstName(state.user.name)}`);
      setTimeout(() => el.resolutionInput.focus(), 120);
    } finally {
      el.loginSubmitBtn.disabled = false;
    }
  }

  function handleLogout() {
    state.user = null;
    saveStoredUser(null);
    renderAuthUI();
    renderAll();
    showToast('You have signed out.');
  }

  async function handlePublish(event) {
    event.preventDefault();
    hideError(el.composerError);
    if (!state.user) {
      scrollToStage();
      return;
    }

    const text = el.resolutionInput.value.replace(/\s+/g, ' ').trim();
    if (text.length < 8) {
      showError(el.composerError, 'Write at least 8 characters to share your resolution.');
      el.resolutionInput.focus();
      return;
    }
    if (text.length > 360) {
      showError(el.composerError, 'Keep your resolution within 360 characters.');
      return;
    }

    el.publishBtn.disabled = true;
    try {
      const { data, error } = await supabaseClient
        .from('resolutions')
        .insert({
          author_name: state.user.name,
          author_key: state.user.authorKey,
          author_initials: state.user.initials,
          author_tone: state.user.tone,
          category: state.composerCategory,
          text,
        })
        .select('id, author_name, author_key, author_initials, author_tone, category, text, created_at, updated_at')
        .single();

      if (error) throw error;

      if (!state.rawResolutions.some((r) => r.id === data.id)) {
        state.rawResolutions.unshift(data);
      }
      markFresh(data.id);
      el.resolutionInput.value = '';
      el.charCount.textContent = '0';
      state.lastFingerprint = '';
      renderAll();
      broadcastSyncNudge('resolution:created');
      showToast('Your 2027 resolution is now live.');
    } catch (err) {
      showError(el.composerError, err.message || 'Could not publish right now.');
    } finally {
      el.publishBtn.disabled = false;
    }
  }

  async function handleCheer(resolutionId) {
    if (!state.user) {
      scrollToStage();
      showToast('Sign in with your name & email to like resolutions.');
      return;
    }

    const target = state.resolutions.find((r) => r.id === resolutionId);
    if (target && target.isOwn) {
      return;
    }

    const userKey = state.user.authorKey;
    if (!state.cheersByResolution.has(resolutionId)) {
      state.cheersByResolution.set(resolutionId, new Set());
    }
    const cheerSet = state.cheersByResolution.get(resolutionId);
    const alreadyCheered = cheerSet.has(userKey);

    if (alreadyCheered) cheerSet.delete(userKey);
    else cheerSet.add(userKey);
    renderAll();

    try {
      if (alreadyCheered) {
        const { error } = await supabaseClient
          .from('resolution_cheers')
          .delete()
          .eq('resolution_id', resolutionId)
          .eq('user_key', userKey);
        if (error) throw error;
      } else {
        const { error } = await supabaseClient
          .from('resolution_cheers')
          .insert({ resolution_id: resolutionId, user_key: userKey });
        if (error && error.code !== '23505') throw error;
      }
      state.lastFingerprint = '';
      broadcastSyncNudge('cheer:updated');
    } catch (err) {
      if (alreadyCheered) cheerSet.add(userKey);
      else cheerSet.delete(userKey);
      renderAll();
      showToast(err.message || 'Could not update like.');
    }
  }

  function openCommentsModal(resolutionId) {
    state.activeCommentsResolutionId = resolutionId;
    hideError(el.commentError);
    el.commentInput.value = '';
    el.commentCharCount.textContent = '0';
    renderCommentsModalContent();
    el.commentsModal.classList.remove('hidden');
    if (state.user) {
      setTimeout(() => el.commentInput.focus(), 80);
    }
  }

  function closeCommentsModal() {
    state.activeCommentsResolutionId = null;
    el.commentsModal.classList.add('hidden');
  }

  async function handleCommentSubmit(event) {
    event.preventDefault();
    hideError(el.commentError);
    if (!state.user || !state.activeCommentsResolutionId) return;

    const text = el.commentInput.value.replace(/\s+/g, ' ').trim();
    if (!text) {
      showError(el.commentError, 'Write a short comment first.');
      el.commentInput.focus();
      return;
    }
    if (text.length > 280) {
      showError(el.commentError, 'Keep your comment within 280 characters.');
      return;
    }

    el.commentSubmitBtn.disabled = true;
    try {
      const { data, error } = await supabaseClient
        .from('resolution_comments')
        .insert({
          resolution_id: state.activeCommentsResolutionId,
          author_name: state.user.name,
          author_key: state.user.authorKey,
          author_initials: state.user.initials,
          author_tone: state.user.tone,
          text,
        })
        .select('id, resolution_id, author_name, author_key, author_initials, author_tone, text, created_at')
        .single();

      if (error) throw error;

      const list = state.commentsByResolution.get(data.resolution_id) || [];
      if (!list.some((c) => c.id === data.id)) {
        list.push(data);
        state.commentsByResolution.set(data.resolution_id, list);
      }
      markFreshComment(data.id);
      el.commentInput.value = '';
      el.commentCharCount.textContent = '0';
      state.lastFingerprint = '';
      renderAll();
      broadcastSyncNudge('comment:created');
      el.commentsList.scrollTop = el.commentsList.scrollHeight;
      showToast('Comment posted live.');
    } catch (err) {
      showError(el.commentError, err.message || 'Could not post comment.');
    } finally {
      el.commentSubmitBtn.disabled = false;
    }
  }

  async function handleDeleteComment(commentId, resolutionId) {
    if (!state.user) return;
    try {
      const { error } = await supabaseClient
        .from('resolution_comments')
        .delete()
        .eq('id', commentId)
        .eq('author_key', state.user.authorKey);
      if (error) throw error;

      const list = state.commentsByResolution.get(resolutionId) || [];
      state.commentsByResolution.set(
        resolutionId,
        list.filter((c) => c.id !== commentId)
      );
      state.lastFingerprint = '';
      renderAll();
      broadcastSyncNudge('comment:deleted');
      showToast('Comment removed.');
    } catch (err) {
      showToast(err.message || 'Could not remove comment.');
    }
  }

  function openEditModal(item) {
    state.editingId = item.id;
    state.editCategory = item.category;
    el.editTextarea.value = item.text;
    el.editCharCount.textContent = String(item.text.length);
    syncCategoryPills(el.editCategories, state.editCategory);
    hideError(el.editError);
    el.editModal.classList.remove('hidden');
    setTimeout(() => el.editTextarea.focus(), 60);
  }

  function closeEditModal() {
    state.editingId = null;
    el.editModal.classList.add('hidden');
  }

  async function handleEditSave(event) {
    event.preventDefault();
    if (!state.editingId || !state.user) return;
    hideError(el.editError);

    const text = el.editTextarea.value.replace(/\s+/g, ' ').trim();
    if (text.length < 8) {
      showError(el.editError, 'Write at least 8 characters.');
      return;
    }

    el.editSaveBtn.disabled = true;
    try {
      const { data, error } = await supabaseClient
        .from('resolutions')
        .update({ text, category: state.editCategory })
        .eq('id', state.editingId)
        .eq('author_key', state.user.authorKey)
        .select('id, author_name, author_key, author_initials, author_tone, category, text, created_at, updated_at')
        .single();

      if (error) throw error;

      const idx = state.rawResolutions.findIndex((r) => r.id === data.id);
      if (idx !== -1) state.rawResolutions[idx] = data;
      markFresh(data.id);
      closeEditModal();
      state.lastFingerprint = '';
      renderAll();
      broadcastSyncNudge('resolution:updated');
      showToast('Resolution updated live.');
    } catch (err) {
      showError(el.editError, err.message || 'Could not update resolution.');
    } finally {
      el.editSaveBtn.disabled = false;
    }
  }

  function openDeleteModal(id) {
    state.deletingId = id;
    el.deleteModal.classList.remove('hidden');
  }

  function closeDeleteModal() {
    state.deletingId = null;
    el.deleteModal.classList.add('hidden');
  }

  async function handleDeleteConfirm() {
    if (!state.deletingId || !state.user) return;
    const id = state.deletingId;
    el.deleteConfirmBtn.disabled = true;
    try {
      const { error } = await supabaseClient
        .from('resolutions')
        .delete()
        .eq('id', id)
        .eq('author_key', state.user.authorKey);

      if (error) throw error;

      state.rawResolutions = state.rawResolutions.filter((r) => r.id !== id);
      state.cheersByResolution.delete(id);
      state.commentsByResolution.delete(id);
      closeDeleteModal();
      state.lastFingerprint = '';
      renderAll();
      broadcastSyncNudge('resolution:deleted');
      showToast('Resolution removed.');
    } catch (err) {
      showToast(err.message || 'Could not remove resolution.');
    } finally {
      el.deleteConfirmBtn.disabled = false;
    }
  }

  function scrollToStage() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => {
      if (state.user) el.resolutionInput.focus();
      else el.loginName.focus();
    }, 380);
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------

  el.loginForm.addEventListener('submit', handleLogin);
  el.signOutBtn.addEventListener('click', handleLogout);
  el.headerSignInBtn.addEventListener('click', scrollToStage);
  el.dockActionBtn.addEventListener('click', scrollToStage);

  el.composerForm.addEventListener('submit', handlePublish);
  el.resolutionInput.addEventListener('input', () => {
    el.charCount.textContent = String(el.resolutionInput.value.length);
  });

  el.composerCategories.addEventListener('click', (event) => {
    const btn = event.target.closest('.pill');
    if (!btn) return;
    state.composerCategory = btn.dataset.category;
    syncCategoryPills(el.composerCategories, state.composerCategory);
  });

  el.editCategories.addEventListener('click', (event) => {
    const btn = event.target.closest('.pill');
    if (!btn) return;
    state.editCategory = btn.dataset.category;
    syncCategoryPills(el.editCategories, state.editCategory);
  });

  el.filterBar.addEventListener('click', (event) => {
    const btn = event.target.closest('.filter-chip');
    if (!btn) return;
    state.filter = btn.dataset.filter;
    syncFilterChips();
    renderResolutions();
  });

  el.searchInput.addEventListener('input', () => {
    state.search = el.searchInput.value;
    renderResolutions();
  });

  el.sortSelect.addEventListener('change', () => {
    state.sort = el.sortSelect.value;
    renderResolutions();
  });

  el.clearFiltersBtn.addEventListener('click', () => {
    state.filter = 'all';
    state.search = '';
    el.searchInput.value = '';
    syncFilterChips();
    renderResolutions();
  });

  el.editForm.addEventListener('submit', handleEditSave);
  el.editTextarea.addEventListener('input', () => {
    el.editCharCount.textContent = String(el.editTextarea.value.length);
  });
  el.editModalClose.addEventListener('click', closeEditModal);
  el.editCancelBtn.addEventListener('click', closeEditModal);
  el.editModal.addEventListener('click', (e) => {
    if (e.target === el.editModal) closeEditModal();
  });

  el.deleteModalClose.addEventListener('click', closeDeleteModal);
  el.deleteCancelBtn.addEventListener('click', closeDeleteModal);
  el.deleteConfirmBtn.addEventListener('click', handleDeleteConfirm);
  el.deleteModal.addEventListener('click', (e) => {
    if (e.target === el.deleteModal) closeDeleteModal();
  });

  el.commentsModalClose.addEventListener('click', closeCommentsModal);
  el.commentsModal.addEventListener('click', (e) => {
    if (e.target === el.commentsModal) closeCommentsModal();
  });
  el.commentForm.addEventListener('submit', handleCommentSubmit);
  el.commentInput.addEventListener('input', () => {
    el.commentCharCount.textContent = String(el.commentInput.value.length);
  });
  el.commentsSignInBtn.addEventListener('click', () => {
    closeCommentsModal();
    scrollToStage();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!el.editModal.classList.contains('hidden')) closeEditModal();
      if (!el.deleteModal.classList.contains('hidden')) closeDeleteModal();
      if (!el.commentsModal.classList.contains('hidden')) closeCommentsModal();
    }
  });

  // Gentle refresh on visibility return (mobile tab switch / laptop wake)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && supabaseClient) {
      fetchInitialData().catch(() => {});
    }
  });

  // Refresh relative timestamps gently every 30s
  setInterval(() => {
    for (const node of el.resolutionsGrid.querySelectorAll('.author-time[data-iso]')) {
      const hasEdited = node.textContent.includes('· edited');
      node.textContent = `${formatRelativeTime(node.dataset.iso)}${hasEdited ? ' · edited' : ''}`;
    }
  }, 30000);

  bootstrap();
})();
