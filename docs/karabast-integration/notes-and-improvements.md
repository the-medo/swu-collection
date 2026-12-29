# Notes and Improvements - Karabast Integration

## Potential Dangers

### 1. Token Expiration Handling
Refresh replaces both credentials. A lost response or a failure to persist the
new token on Karabast can still require reapproval. A successful refresh starts
a new 365-day window. SWUBase does not run a background renewal job.

### 2. Encryption Key Dependency
All sensitive data is encrypted using `TOKEN_ENCRYPTION_KEY`. If this key is lost or changed, all existing integrations will be broken and users will need to re-link their accounts.

### 3. Lack of Rate Limiting
The `link-confirm` and `refresh-token` endpoints are publicly accessible (protected by client secret). These should ideally have rate limiting to prevent brute-force attempts on tokens, even though tokens are long and random.

### 4. Plaintext linkToken in URL
The `linkToken` is passed back to Karabast as a query parameter in the redirect URI. While common in OAuth2 (as `code`), it's a potential leak point if the user's browser history or logs are compromised.

## Recommended Improvements

### 1. Disconnect history
Karabast and the SWUBase account owner can both remove the link. Both paths
delete the integration row. If an audit history is needed, retain only the
minimum event metadata and keep credentials out of it.

### 2. Webhook Notifications
If Swubase data changes (e.g., user deletes a deck), we could implement webhooks to notify Karabast if they have the appropriate scopes.

### 3. Scopes Enforcement
The `scopes` are stored but not currently enforced by the API (as the API doesn't have many protected resources for integrations yet). When adding more endpoints for Karabast, we must ensure they check the authorized scopes.

### 4. Detailed Logging
Add audit logs for integration events (link created, approved, refreshed, failed attempts) to help with debugging and security monitoring.
