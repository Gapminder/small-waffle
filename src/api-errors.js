// /v3 parses queries with urlon 3 (npm "urlon"); /v2 and the deprecated v1 routes use the vendored URLON 2.1.0.
// The parse error must name the syntax of the route that was called: a v3 caller told "URLON v2.1.0"
// goes and writes the wrong syntax.
export const V3_QUERY_EXAMPLE = "$language=en&select$key@=concept;&value@=concept_type&=name;;&from=concepts";
export const V2_QUERY_EXAMPLE = "_language=en&select_key@=concept;&value@=concept/_type&=name;;&from=concepts";

function queryParsingHelp(datasetSlug, api_version) {
  const slug = datasetSlug || "fasttrack";
  if (api_version === "v3") return [
    `/v3 expects a DDF query encoded with URLON 3 (npm "urlon" ^3): $ opens an object, @ an array, = a string, : a number or boolean, ; closes, and / escapes a special character (so $in is written $/$in).`,
    `Example: /v3/${slug}?${V3_QUERY_EXAMPLE}`,
    `The older URLON 2.1.0 syntax (_select_key@=...) is rejected here; it is still accepted on /v2.`,
    `Unpinned URLs (/v3/${slug} or /v3/${slug}/BRANCH) answer 302 to /v3/${slug}/BRANCH/COMMIT: follow redirects (curl -L), and single-quote the URL in a shell so $ is not expanded.`,
  ].join("\n");
  return [
    `/v2 expects a DDF query encoded with the old URLON 2.1.0 syntax.`,
    `Example: /v2/${slug}?${V2_QUERY_EXAMPLE}`,
    `For the current URLON 3 syntax ($select$key@=...), use /v3 instead.`,
  ].join("\n");
}

// Body of the 302 that pins an unpinned query URL to a branch and commit.
// It keeps Koa's "Redirecting to ..." first line, then says why, for clients that do not follow redirects.
export function pinningRedirectBody(target, api_version = "v3") {
  return [
    `Redirecting to ${target}`,
    ``,
    `small-waffle answers queries only on a pinned URL: /${api_version}/DATASET/BRANCH/COMMIT?QUERY.`,
    `A URL without a branch or commit, or with an unknown one, is redirected (302) to the dataset's default branch and its current commit; the Location header has the pinned URL.`,
    `Follow the redirect (curl -L, or fetch's default), or call the pinned URL directly. The pinned URL's response is cached for a long time; this redirect for 5 minutes.`,
    ``,
  ].join("\n");
}

export default function errors(datasetSlug, branch, commit, api_version = null) {
  return {
    NO_DATASET_GIVEN: [
      400,
      `Received a request with no dataset provided`, 
      `Please specify a dataset like https://waffle-endpoint.com/${api_version || "v3"}/fasttrack`
    ],
    DATASET_NOT_CONFIGURED: [
      403,
      `Dataset not configured: ${datasetSlug}`,
      `Check if the dataset is correctly added into the control list on google spreadsheet or supabase`
    ],
    BRANCH_NOT_CONFIGURED: [
      403,
      `Branch not configured: ${datasetSlug}/${branch}`,
      `Check if the branch is correctly added into the control list on google spreadsheet or supabase`
    ],
    DATASET_NOT_FOUND: [
      404,
      `Dataset present in config but not correctly synced: ${datasetSlug}`,
      `Try to sync this dataset https://waffle-endpoint.com/sync/${datasetSlug}/`
    ],
    SYNC_UNAUTHORIZED: [
      401,
      `User doesn't have access to sync datasets or needs to login`,
      `Log in, make sure you have premission rights and those are synced with the server: https://waffle-endpoint.com/synconly/acl`
    ],
    DATASET_UNAUTHORIZED: [
      401,
      `User doesn't have access to the dataset or needs to login: ${datasetSlug}`,
      `Log in, make sure you have premission rights and those are synced with the server: https://waffle-endpoint.com/synconly/acl`
    ],
    DEFAULT_COMMIT_NOT_RESOLVED: [
      500,
      `Server failed to resolve the default commit for dataset ${datasetSlug}`,
      `Try to sync this dataset https://waffle-endpoint.com/sync/${datasetSlug}/`
    ],
    NO_READER_INSTANCE: [
      500,
      `No reader instance found for ${datasetSlug}/${branch}/${commit}`,
      `Try to sync this dataset https://waffle-endpoint.com/sync/${datasetSlug}/`
    ],
    NO_QUERY_PROVIDED: [
      400,
      `No query provided for ${datasetSlug}`,
      `The URL must have a DDFQL query part after ?`
    ],
    QUERY_PARSING_ERROR: [
      400,
      `Query failed to parse for ${datasetSlug}`,
      queryParsingHelp(datasetSlug, api_version)
    ],
    ASSET_NOT_PROVIDED: [
      400,
      `No asset provided in the route`,
      `Please specify an asset like https://waffle-endpoint.com/sg-master/assets/world-50m.json`
    ],
    QUERY_STRUCTURE_ERROR: [
      400,
      `Too many query structure errors`,
      `The query has structural issues according to ddf-query-validator`
    ],
    QUERY_DEFINITION_ERROR: [
      400,
      `Too many query definition errors`,
      `The query has definition issues according to ddf-query-validator`
    ],
    VALIDATE_UNAUTHORIZED: [
      401,
      `User doesn't have access to validate datasets or needs to login`,
      `Log in, make sure you have permission rights and those are synced with the server: https://waffle-endpoint.com/synconly/acl`
    ],
    VALIDATE_NO_SLUG: [
      400,
      `Received a validate request with no dataset provided`,
      `Please specify a dataset like https://waffle-endpoint.com/validate/fasttrack`
    ],
  }
}
