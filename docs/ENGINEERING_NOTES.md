# Engineering notes: making LinkSphere production ready

What was slow or wrong, why, what changed, and how it was measured. All numbers come from a laptop with made-up data. None come from real users or from the live site.

## How it was measured

- **Data:** 5,000 people, 100,000 posts, 150,000 follows, 250,000 likes, 120,000 comments, 100,000 notifications, in a local MongoDB.
- **Machine:** Intel i5-1135G7, 8 GB, on battery. Before and after ran on the same machine in the same state.
- **Load:** 10 clients, each sending its next request when the last one is answered. This finds slow queries. It does not show how many users the live site can hold.
- **p95** means 95 of 100 requests were at least this fast.
- **Documents read** is how many records MongoDB opened to answer one request. It doesn't depend on the machine, so it is the fairest number here.

The "before" code is commit `5f3f001`. Load results are from 25 December 2026, races and browser results from 29 December. The "after" load run includes the move from Mongoose 8 to 9.

## 1. Lists and search read far more than they showed

| Request | p95 before | p95 after | Documents read |
| --- | --- | --- | --- |
| Search, rare word | 1,987 ms | 50 ms | 105,004 → 8 |
| Search, common word | 113 ms | 76 ms | 5,154 → 154 |
| Notifications, inbox of 50,000 | 1,306 ms | 76 ms | 50,051 → 63 |
| Unread count, 40,000 unread | 105 ms | 18 ms | index entries: 40,027 → 100 |
| Who to follow | 113 ms | 35 ms | 4,999 → 55 |
| Trending tags | 171 ms | 4 ms | answer kept for 60 s |

**Search.** An index is a sorted list, like the index of a book. It helps only if you know how the entry starts. The old search looked for letters anywhere in the text, so MongoDB had to open every post until it had enough results; a rare word meant all of them. Each post now stores its list of words, and that list is indexed. Searching "rea" jumps to the entries starting with "rea".
*Cost:* search matches the start of words, not the middle ("act" no longer finds "react"). The index takes about 51 MB per 100,000 posts.

**Notifications.** The list is sorted by time and then by id, so paging is exact. The index held only the time. MongoDB couldn't use it for the full order, so it read and sorted all 50,000 to return one page. With the id added to the index, the entries are already in order and it stops after one page.

**Unread count.** The badge can't show more than "99+", so counting stops at 100.

**Trending tags.** Everyone sees the same answer, so it is remembered for a minute. Requests arriving while it is worked out share the same work. Each copy of the API has its own memory.

## 2. Requests arriving at the same moment

Checking and then writing are two steps, and another request can slip in between. Each case ran 20 times.

| Case | Before | After |
| --- | --- | --- |
| 5 sign-ups with one email | server error in 20 of 20 | clear "already exists" answer |
| 5 people claim one username | server error in 20 of 20 | clear "taken" answer |
| A comment deleted 5 times at once | wrong count in 20 of 20 | 0 of 20 |
| A post deleted 5 times at once | wrong count in 20 of 20 | 0 of 20 |

**Duplicates.** The database's unique index always refused the second account, so data was safe. The code only didn't expect the refusal and answered 500. It is now turned into a 409 with a message.

**Counts.** Every delete used to lower the count, even when another request had already removed the comment. Now the count drops by the number of records the database says it really removed.

**Likes and their notifications.** Liking saves the like and then the notification. An unlike in between looked for a notification that wasn't there yet, and the author kept one for a like that no longer existed. The reverse could happen too: a late unlike removed the notification of a newer like. This showed up in 1 of 20 runs, long after the first runs had passed, because it needs exact timing. The tests now hold one step still to force both orders, and they failed every time on the old code. The notification now has the same id as its like, so an undo removes that one only, and after saving it the code checks that the like still exists. Follows had the same problem and the same fix.
*Limit:* if the server stops between the two steps, the count or notification can still be wrong. Only a database transaction would prevent that.

## 3. Deleting a long thread

Deleting a thread of 200 comments, with 60,000 other comments in the database, took **10 s** (middle of 5 tries) and now takes **9 to 25 ms**. The old code asked the database for the replies to each reply, one question at a time. Now one query reads who answers whom on that post, and the thread is followed in memory.

## 4. A long feed in the browser

Production build, Chrome slowed down 4 times, three runs each, with a mocked API:

| | Before | After |
| --- | --- | --- |
| Pressing like with 400 posts on the page | 687 to 767 ms | 38 to 53 ms |
| Pressing like with 10 posts | 40 to 50 ms | 32 to 39 ms |
| Requests when going back to a 400-post feed | 40 | 0 |

- One like used to redraw every post. Posts are now memoized (skipped when their data is the same), and the browser skips layout for posts off screen.
- Going back used to reload every page of the feed. It now stays as it was, and Home fetches new posts with one request.
- **The feed could stop loading.** The browser reports "the end is visible" in batches, and the code read only the first report, which could be the older "not visible". It now reads the last one. This happened in 1 of 10 fast scrolls on 25 December, but in 0 of 10 on 29 December, before and after. So those runs don't prove the fix; `InfiniteList.test.tsx` does, by sending exactly that batch.

## 5. Failures and security

- **Request logs contained the session cookie.** Anyone reading the logs could have signed in as someone else. Headers are no longer logged.
- **Reading your own session counted as a sign-in attempt**, so the 31st page load in 15 minutes was refused. Only real attempts count now: 10 wrong passwords per account and address, 100 tries per address. The counts are in MongoDB, because each copy of the API has its own memory.
- **Errors looked like empty pages.** Failed comments showed "No comments yet". They now show an error with a retry button.
- **Comments after the 500th couldn't be reached.** They now load page by page.
- **The health check** said "ok" with the database down. It now asks the database and answers 503. The first version trusted Mongoose's "connected" flag and once answered 503 on the live site although the next four checks passed. The likely reason is a paused function waking up, so it now relies on the question alone.
- Bad input that caused a 500 now gets a 400 or 413. `npm audit` went from 2 critical findings to 0.

## Not solved

- **Following 1,500 people:** the feed still takes about 170 ms at p95 and reads 1,544 documents. The usual fix, writing each post into every follower's feed, makes posting slower and isn't worth it at this size.
- **A post with 2,000 comments** still takes about 390 ms if 500 are requested at once. The app asks for 100.
- **Not tested:** real traffic, load on Vercel and Atlas, and whether the limits see the right address behind Vercel's proxies.

## Run it again

These use their own local databases, never the one in `.env`.

```bash
npm run bench:seed              # once: makes the local data
npm run bench:load -- after     # writes bench/results/after.json
npm run bench:races -- after    # writes bench/results/races-after.json
```

In the frontend repo, after `npm run build`: `npm run bench:feed -- after`, and `npm run bench:feed -- after stalls`.
