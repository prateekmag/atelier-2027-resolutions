# Atelier 2027 — Live New Year Resolution Wall

A classy, real-time New Year 2027 resolution website where guests sign in with their name and email, publish categorized resolutions, applaud others' posts **live** worldwide via **Supabase Realtime**, and track post counts in a sticky bottom dock and editorial footer.

## Live Architecture

- **Frontend**: Static HTML5, CSS3, and vanilla JS in [`public/`](./public), deployed live via **GitHub Pages** (and ready for one-click Netlify hosting via [`netlify.toml`](./netlify.toml)).
- **Database & Realtime**: **Supabase Postgres** (`resolutions`, `resolution_cheers`, and `resolution_comments` tables with Row Level Security) + **Supabase Realtime** (`postgres_changes` + **Presence** for the live `"N here"` viewer count).
- **Privacy by Design**: Raw email addresses never leave the visitor's browser — only a one-way SHA-256 hash (`author_key`) is sent to identify a guest's own posts, likes, and comments across devices.
- **Local Option**: [`server.js`](./server.js) is also included for running locally without any external dependencies (`npm start`).

## Features

- Name & email guest login (persisted cleanly in `localStorage`)
- Publish, edit, and delete your own 2027 resolutions (with 7 theme categories)
- Like other users' resolutions in real time (heart icon with live count)
- Comment on resolutions and view the full live comment thread in a modal (with delete for your own comments)
- Search, filter (`All`, `My Posts`, themes), and sort (`Newest first`, `Most liked`)
- Live **Total Resolutions Posted**, **Your Posts**, **Contributors**, **Likes Shared**, and **Comments** counters in the footer, plus a sticky bottom counter dock

## Project Structure

```
.
├── .github/workflows/deploy-pages.yml  # Automatic GitHub Pages deployment
├── netlify.toml                        # Optional Netlify static publish config
├── public/
│   ├── index.html                      # Editorial HTML layout
│   ├── styles.css                      # Obsidian & champagne-gold theme
│   ├── config.js                       # Supabase URL & publishable key (safe for client)
│   └── app.js                          # Supabase Realtime, Presence & UI state
├── server.js                           # Standalone local Node.js SSE server (optional)
└── package.json
```

## Run Locally

```bash
npm start
```

Open `http://127.0.0.1:3027` in your browser.
