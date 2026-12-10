# Social publishing automation

The backend now has a scheduled publishing queue and server-side provider adapters for Facebook Pages, Instagram professional accounts, TikTok Direct Post, and YouTube video uploads.

## Automatic flow
1. Create a post with `POST /api/social/posts`.
2. Supply a future `scheduledAt` to put it in `pending_approval`.
3. Approve it with `POST /api/social/posts/:id/approve`.
4. The backend worker checks the queue every 30 seconds and publishes when the scheduled time arrives and provider credentials are configured.
5. Transient errors are retried with exponential backoff (up to five attempts); permanent errors become `failed`. Ambiguous TikTok processing timeouts become `needs_review` to avoid accidental duplicate posts.
6. Inspect status with `GET /api/social/automation/status`, posts with `GET /api/social/posts`, and audit history with `GET /api/social/posts/:id/attempts`.

All API endpoints require `Authorization: Bearer APP_API_KEY`. Provider credentials belong only in the backend hosting provider's encrypted environment secrets, never in Android assets, browser code, Git commits, or APKs.

## Required Render environment variables
- Media security: `MEDIA_ALLOWED_HOSTS` (comma-separated exact CDN/storage domains, e.g. `media.example.com,cdn.example.com`); media URLs outside this allowlist are rejected.
- Facebook Pages: `META_FACEBOOK_PAGE_ID`, `META_PAGE_ACCESS_TOKEN`
- Instagram professional account: `META_INSTAGRAM_USER_ID`, and the Meta Page access token above
- TikTok: `TIKTOK_ACCESS_TOKEN`, optional `TIKTOK_PRIVACY_LEVEL`
- YouTube: `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`, optional `YOUTUBE_DEFAULT_PRIVACY`

The `render.yaml` declares these values as unsynced secrets (except safe defaults). Configure them in the Render service dashboard after the relevant developer apps and accounts have been authorized.

## Provider-specific requirements and safeguards
- Facebook Page publishing uses the Meta Graph API and requires a Page access token with the appropriate Page tasks and permissions, including `pages_manage_posts`.
- Instagram publishing requires an eligible professional account, media URL reachable by Meta, and the correct Meta permissions/account linkage.
- TikTok Direct Post requires `video.publish`, creator-info lookup, user authorization, a verified media domain for `PULL_FROM_URL`, and TikTok app audit for public visibility. The default privacy is `SELF_ONLY`; configure another privacy level only when returned by the creator-info endpoint and after the app meets TikTok UX/audit requirements.
- YouTube uses OAuth refresh tokens and resumable video upload. The default privacy is `private`; set `YOUTUBE_DEFAULT_PRIVACY` to `public` or `unlisted` only after the channel owner explicitly chooses that behavior.
- Media must be publicly reachable over HTTPS and its hostname must be in `MEDIA_ALLOWED_HOSTS`. Avoid redirecting media URLs; YouTube downloads reject redirects to prevent server-side request forgery. The YouTube worker currently limits fetched video files to 256 MB.
- Tokens can expire or be revoked. Meta and TikTok token refresh/re-consent flows still need to be completed; rotate or reconnect credentials when the provider rejects them.
- Scheduled posts are not created until the owner approves them. No provider credentials or social accounts have been connected by this code change.

## API example
```json
{
  "platform": "facebook",
  "caption": "Konten yang telah diperiksa",
  "mediaUrls": ["https://media.example.com/post.jpg"],
  "scheduledAt": "2027-01-01T10:00:00+07:00"
}
```

This code change supplies the publishing engine, not platform app approval or account authorization. Real posting remains disabled per platform until its server-side credentials and required permissions are configured.
