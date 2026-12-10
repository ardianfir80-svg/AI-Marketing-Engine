# Social publishing foundation

This branch adds a first safe backend layer for multi-platform publishing.

## Supported content targets
- Facebook
- Instagram
- TikTok
- YouTube

## API (all endpoints require `Authorization: Bearer APP_API_KEY`)
- `POST /api/social/posts`: create a draft, or a post awaiting approval when `scheduledAt` is supplied.
- `GET /api/social/posts`: list the latest 100 posts; optional `?status=`.
- `POST /api/social/posts/:id/approve`: record explicit owner approval.
- `POST /api/social/posts/:id/cancel`: cancel a queued post.

Example body:
```json
{
  "platform": "facebook",
  "caption": "Caption yang sudah ditinjau",
  "mediaUrls": ["https://cdn.example.com/promo.jpg"],
  "scheduledAt": "2027-01-01T10:00:00+07:00"
}
```

## Important current limitation
This is a content queue and approval foundation, **not yet a live auto-publisher**. No platform OAuth tokens or publishing calls are implemented in this change. Publishing adapters must be added separately for each official API after app registration, permissions, account authorization, media requirements, and platform review are completed. A scheduled record will not be published until a verified publisher worker exists.

## Security rules
- Keep app keys and provider tokens server-side.
- Never put provider secrets in Android assets, APKs, or browser code.
- Use HTTPS media URLs only.
- Keep explicit approval before external publication.
- Record provider response IDs and failures when publisher adapters are introduced.
