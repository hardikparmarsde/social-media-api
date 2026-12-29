# LinkSphere API

The backend for [LinkSphere](https://github.com/hardikparmarsde/social-media-app), a small social network: posts with photos, likes, threaded comments, follows, notifications, search, and sign-in with email or Google.

**Stack:** Node.js, Express 5, TypeScript, MongoDB with Mongoose, Zod, Vitest and Supertest.

## What it does

| Area | Endpoints |
| --- | --- |
| Sign-in | `POST /auth/signup` · `POST /auth/login` · `POST /auth/google` · `POST /auth/logout` · `GET /auth/me` |
| Profiles | `GET /users/:username` · `PATCH /users/me` · `POST /users/me/avatar` · `POST /images/sign` · `GET /users/check-username` · `GET /users/username-ideas` · `GET /users/suggestions` · `POST /users/me/delete` |
| Following | `POST` and `DELETE /users/:username/follow` · `GET /users/:username/followers` · `GET /users/:username/following` |
| Posts | `GET /posts?feed=all\|following&tag=&cursor=` · `POST /posts` · `GET`, `PATCH`, `DELETE /posts/:id` · `PUT` and `DELETE /posts/:id/like` |
| Comments | `GET` and `POST /posts/:id/comments` (with `parentId` for replies) · `DELETE /comments/:id` |
| Notifications | `GET /notifications` · `GET /notifications/unread-count` · `POST /notifications/read` |
| Search | `GET /search?q=` (people, posts, `#tags`) · `GET /search/trending-tags` |

## How it's built

- **Sessions** are a signed JWT in an `httpOnly`, `SameSite=Lax` cookie, so page scripts can't read it. The frontend calls the API through its own domain, which keeps the cookie first-party.
- **Google sign-in** checks the ID token from Google's button with `google-auth-library`. A Google account is linked to an existing email account only when Google has verified that email.
- **Ownership is checked on the server.** Only a post's author can edit or delete it. A comment can be deleted by its author or by the post's author, and its replies go with it.
- **Every input is checked with Zod.** Errors come back as `{ error: { message, details: { fields } } }`, so the frontend can show a message next to each field.
- **The feed pages with a cursor** (time and id), not skip/limit, so no post is repeated or skipped when new ones arrive.
- **Likes and follows are idempotent.** Unique indexes stop a like or follow being counted twice, and undoing one also takes back its notification.
- **Photos go straight from the browser to Cloudinary** with a signed upload, so they never pass through the API and can be up to 10 MB. The API signs the upload (signed-in people only, our folder only, images only) and later accepts only links that point into that folder.
- **Deleting an account** asks for the password again (or a fresh Google sign-in), then removes its posts, photos, comments, likes, follows and notifications, and corrects everyone else's counts. If a step fails, trying again carries on from there. Sessions left on other devices can't post any more.
- **Rate limits** cover the whole API, with stricter ones on sign-in routes. Helmet sets the security headers.

What was slow or wrong, and how the fixes were measured, is in [docs/ENGINEERING_NOTES.md](docs/ENGINEERING_NOTES.md).

## Run it locally

```bash
npm install
npm run dev:memory    # in-memory MongoDB with demo data, nothing to install
```

The demo login is `demo@linksphere.dev` with the password `demo-password`.

To use a real database, copy `.env.example` to `.env`, fill it in, then run `npm run dev`. Run `npm run seed` to add the demo data to an empty database.

## Tests

```bash
npm test
```

The tests run against an in-memory MongoDB. They cover sign-up, login and Google sign-in, ownership checks, cursor paging, likes, threaded comments, following, notifications, search, account deletion and requests that arrive at the same moment.

## Deploy (Vercel)

The whole API runs as one Vercel function (`api/index.js` → `src/serverless.ts`). It connects to MongoDB on the first request and reuses the connection while the function stays warm.

1. Import this repo as a new Vercel project. The settings come from `vercel.json`.
2. Add the environment variables: `MONGODB_URI`, `JWT_SECRET`, `CLIENT_ORIGIN`, `GOOGLE_CLIENT_ID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `NODE_ENV=production`.
3. In MongoDB Atlas, under *Network Access*, allow `0.0.0.0/0`: Vercel's addresses change.

If the database has posts from before search used stored words, run `npm run backfill:words` once with that database's `MONGODB_URI`. Until then search doesn't find them.

It still runs as a normal server anywhere else: `npm ci && npm run build`, then `npm start`.

## Licence

MIT
