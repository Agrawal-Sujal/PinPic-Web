# PinPic Web

Modern React web application for PinPic — turning your camera roll into an interactive geographical memory map with offline-first sync.

## Features

- **Interactive Map**: Geographical memory exploration powered by Leaflet with custom photo pins, KD-Tree clustering, adjustable cluster radius, trip replay overlay, and light/dark map tiles.
- **Photo Upload & EXIF Extraction**: Upload photos directly from your browser with client-side EXIF GPS & timestamp extraction (`exifr`) and direct S3 upload via 15-minute presigned `PUT` URLs.
- **Offline-First Sync**: Local IndexedDB storage (`PinPicDatabase` via Dexie v8) with versioned pending-row tracking, batched 4-stage push, delta pull with echo suppression, and background image blob caching.
- **Gallery**: Responsive photo grid with multi-selection mode, visibility management (`PUBLIC` / `PRIVATE`), full-screen viewer, zip downloads (`fflate`), and batch deletion.
- **Events & Stories**: Create and view local-only Trip, Day Out, Visit, Event, and Custom story collections (stored in browser IndexedDB).
- **Social Discovery**: Search users, follow/unfollow explorers, and view other users' public profiles and maps.
- **Profile & Customization**: Manage profile photo, personal information, and switch between Light, Dark, or System themes matching PinPic's design system.
- **Chat**: Built-in chat page scaffold (`/chat`).

## Tech Stack

- **Framework**: React 18 + Vite 6
- **Styling**: Tailwind CSS 3 (custom coral & teal palette matching Android theme)
- **Routing**: React Router v6
- **Local Database & Sync**: Dexie 4 (IndexedDB)
- **Mapping**: Leaflet + React-Leaflet + custom KD-Tree clustering (`src/domain/map/`)
- **Metadata & Utilities**: Exifr (EXIF GPS/date), fflate (ZIP export), date-fns, Lucide React
- **API**: Axios with JWT authentication interceptors

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Environment Variables (optional)
Create `.env` from `.env.example` if needed. Notable Vite variables:
- `VITE_DEV_PORT` — dev server port (defaults to `3001`)
- `VITE_API_PROXY_TARGET` — `/api` proxy target for local dev (defaults to `http://localhost:8081`, the debug gateway; override to `http://localhost:8082` to hit local Spring Boot directly)
- `VITE_API_BASE_URL` — API base URL for built bundles (defaults to `/api`)
- `VITE_GOOGLE_CLIENT_ID` — Google OAuth client ID for Google Sign-In

### 3. Start Vite Development Server
```bash
npm run dev
```
The app runs at `http://localhost:3001` by default, proxying `/api` requests to `http://localhost:8081`.

### 4. Production Build & Preview
```bash
npm run build
npm run preview
```
`vite preview` serves the built bundle on port `3000`.
