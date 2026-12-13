# Custom browser catalog providers

In Orbit, open Settings and find Custom catalog providers. Use **Load example** to start a version 1 mapping. Change the provider ID, name, HTTPS origin, endpoint path, and field mappings to match the provider's documented response.

- `origin` is the exact HTTPS origin, such as `https://api.your-provider.com`. Put the path in `path`, for example `/v1/catalog`.
- `resultsPath` locates the array of results. Use `data.results` for nested JSON or an empty string for an array at the response root.
- `fields.id` and `fields.title` are required. Use dot-separated field paths for nested properties. Map `fields.type` to a property containing `movie` or `tv`, or set `mediaType` to a fixed value. Optional mappings include `description`, `releaseDate`, and `playback`. A playback mapping must return a supported direct video URL on the approved origin. In browse and search, Orbit uses placeholders for custom-provider artwork.
- Set `queryParameter` to the endpoint's search parameter. Set `catalog` to `false` if the endpoint requires a search term.
- Set `pageParameter` to the documented one-based page field or variable. Stream requests more pages only when you select **Load more from custom catalogues**. Paging stops after an empty or repeated page, 10 pages, or 500 titles per provider.
- Set `refreshMinutes` to a whole number between 5 and 1440, or `0` to turn off scheduled refresh. The default is 15 minutes. Stream refreshes the first catalogue page while its tab is visible. It preserves expanded pages and individual search results while you browse. Results stay in this tab’s memory, and requests pause when the tab is hidden.
- Set `auth` to `none` for an active catalog. Set it to `bearer` to connect an authenticated endpoint for the current tab. Enter the token in the test form, outside the JSON.

Select **Review mapping**, approve the exact destination, then select **Test connection**. Review the normalized preview before enabling the provider. Each result must provide a stable external ID, a title, and a recognized media type. A provider's ID should stay the same when its mapping changes. Choose a new provider ID for an independent catalog.

Credential-free mappings are stored in this browser. **Enable for this tab** activates a tested bearer connection until the tab reloads or closes. Orbit keeps the token only in memory and sends it only to the approved endpoint origin. Use **Pause** to suspend requests or **Export mapping** to download the versioned JSON. Import the JSON in another browser, approve the origin, and run the connection test. The export contains declarative fields and excludes credentials. Set `priority` to a value from 0 to 1000, with lower numbers appearing first. The default is 100.

The endpoint must serve the configured JSON or XML format and permit CORS for Orbit's origin. Bearer testing also requires permission for the Authorization request header. The browser omits cookies, refuses redirects, times out requests after eight seconds, and limits each response to 1 MB. When search is configured, terms typed in Stream are sent to the approved provider.

This connector handles documented REST GET endpoints with JSON or compatible XML responses and read-only GraphQL JSON queries. It can open an explicitly mapped same-origin video on demand. A direct playback URL must work without the catalog bearer header. For compatible public OAuth clients, use device authorization to obtain a tab-scoped bearer. OAuth authorization-code redirects, client secrets, and persistent credentials are outside the device grant flow.

### Suggest a mapping from documentation

In **Settings → Custom catalog providers**, expand **Suggest mappings from an API specification**. Load a public HTTPS JSON specification URL or paste a document for OpenAPI 3.0, OpenAPI 3.1, or Swagger 2.0. URL loading requests that document directly from the browser with CORS, without credentials or redirects, up to 256,000 bytes. Pasted documentation is parsed locally. Orbit displays the loaded document’s origin and waits for your review and approval before testing a suggested endpoint. Choose a default media type only for an endpoint whose results all share that type.

Orbit suggests up to ten mappings for documented HTTPS GET operations with a 200 JSON response containing a single identifiable media array. Each entry needs a typed `id` or `mediaId` and `title` or `name`. Orbit recognizes a documented movie/TV enum, an optional query parameter named `q`, `query`, or `search`, and an integer `page` parameter. For OpenAPI servers, discovery uses the first URL at the most specific declared scope. Local schema references are supported within bounded traversal. Use a manual mapping for other schemas, required arguments, or custom fields. The existing connection test supports anonymous access or a bearer-token connection for the current tab.

Select a suggested endpoint to place its mapping in the editor. Then review the mapping, approve its origin, and test the connection before enabling the provider. The API still needs browser CORS support.

For a provider that documents an IMDb title ID, map `fields.imdbId` to that field. On the title's details, **Verify IMDb identity** asks the configured TMDB adapter for the exact identifier. A single same-type match can be opened as a canonical Orbit title or used for a new Watchlist entry. Preserve the original provider ID for the request mapping and review ambiguous results.

### Map an XML catalogue

Use `"format": "xml"` in a manual mapping. The HTTPS response must be UTF-8 and have an XML content type. Set `resultsPath` to the repeated record tag, relative to the document's root. With the following response, use `"resultsPath": "items.video"`, `"fields": {"id": "attributes.id", "title": "title"}` and `"mediaType": "movie"`.

```xml
<catalogue>
  <items>
    <video id="107"><title>Example Movie</title></video>
  </items>
</catalogue>
```

Orbit reads fields from text elements, nested tags, or attributes using the `attributes` component. Intermediate results-path tags must each appear once. Use simple tag and attribute names without namespaces. Document types, entity declarations, and processing instructions are refused before XML parsing. The result list uses the same normalization, identity, and safe playback URL rules as JSON.

### Map a GraphQL catalogue

For a documented GraphQL API that permits requests from Orbit's browser origin, specify the endpoint path and include a `graphql` object in the version 1 mapping. Use one named query and map its response array under `data`.

```json
{
  "version": 1,
  "id": "example-graph",
  "name": "Graph catalogue",
  "origin": "https://media.example.org",
  "path": "/graphql",
  "resultsPath": "data.titles",
  "auth": "none",
  "mediaType": "movie",
  "queryParameter": "search",
  "pageParameter": "page",
  "fields": { "id": "id", "title": "title" },
  "graphql": {
    "query": "query OrbitTitles($search: String, $page: Int!, $limit: Int!) { titles(search: $search, page: $page, limit: $limit) { id title } }",
    "variables": { "limit": 20 }
  }
}
```

Use `queryParameter` and `pageParameter` for declared `String` and `Int` variables. Orbit inserts search text and the page number as variables in the JSON POST body. For a browseable endpoint, use a nullable search variable, or mark the mapping search-only with `"catalog": false`. Other fixed scalar inputs can be declared under `graphql.variables`. Enter authentication in the separate Settings form.

The query syntax check refuses mutations, subscriptions, introspection, directives and named fragments. Responses that report GraphQL errors fail the connection test without displaying provider error details. Use the same review, exact-origin approval and preview steps as REST. OpenAPI suggestions are for documented REST JSON endpoints. Use manual mapping for GraphQL.


### Connect a bearer provider with OAuth device authorization

Review and approve a manual mapping with `"auth": "bearer"`. Expand **Use OAuth device authorization** below **Test connection**. Enter the documented issuer origin, its device and token endpoint paths, your public client ID, and any catalogue scopes. If the verification page is at a different origin, enter and approve its exact HTTPS origin before requesting a code. The API origin remains separately approved in the mapping.

Select **Get verification code**, then open the provider’s verification page and enter the displayed code. Orbit waits for the provider’s approval, tests the mapping with the resulting bearer, and lets you review the normalized preview before selecting **Enable for this tab**. The browser must be able to reach the OAuth endpoints through CORS. Orbit honors the polling interval, stops on cancellation or expiry, and excludes device, access, and refresh tokens from portable configuration. The current tab holds the access token in memory until its known expiry, reload, or close. [OAuth device authorization standard](https://www.rfc-editor.org/rfc/rfc8628.html)

Orbit applies Retry-After for HTTP 429 and for temporary HTTP 503 responses that expose the header to the browser. It pauses calls to the same origin during that period. If a 429 response omits Retry-After, Orbit waits one minute. [HTTP Retry-After](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3)

**Settings → Custom catalog providers** shows each configured provider's capabilities and the latest request observed in this tab, including elapsed time and any HTTP failure status. It shows the retry time when Orbit is waiting for the provider. Orbit updates the status from catalogue requests or a connection test you run. Connection history stays in the tab's memory and contains no credentials, search terms, or response content.
