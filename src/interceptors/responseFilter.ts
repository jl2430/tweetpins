/**
 * Response Filter
 *
 * Utilities for filtering and identifying GraphQL responses from X's API.
 */

import { GraphQLEndpoint } from '../types';

// ============================================================================
// URL Pattern Matching
// ============================================================================

/**
 * GraphQL endpoint patterns
 */
const GRAPHQL_PATTERNS = {
  base: '/i/api/graphql/',
  bookmarks: 'Bookmarks',
  tweetDetail: 'TweetDetail',
  tweetResultByRestId: 'TweetResultByRestId',
};

/**
 * Check if a URL is a GraphQL API request
 */
export function isGraphQLRequest(url: string): boolean {
  return url.includes(GRAPHQL_PATTERNS.base);
}

/**
 * Get the endpoint type from a URL
 */
export function getEndpointType(url: string): GraphQLEndpoint {
  if (!isGraphQLRequest(url)) {
    return 'unknown';
  }

  // Extract the operation name from the URL
  // URL format: /i/api/graphql/{hash}/{OperationName}
  const match = url.match(/\/i\/api\/graphql\/[^/]+\/([^?]+)/);
  if (!match) {
    return 'unknown';
  }

  const operationName = match[1];

  if (operationName === GRAPHQL_PATTERNS.bookmarks) {
    return 'Bookmarks';
  }

  if (
    operationName === GRAPHQL_PATTERNS.tweetDetail ||
    operationName === GRAPHQL_PATTERNS.tweetResultByRestId
  ) {
    return 'TweetDetail';
  }

  return 'unknown';
}

/**
 * Check if a URL is a Bookmarks endpoint
 */
export function isBookmarksEndpoint(url: string, pattern?: string): boolean {
  const searchPattern = pattern || GRAPHQL_PATTERNS.bookmarks;
  return isGraphQLRequest(url) && url.includes(searchPattern);
}

/**
 * Check if a URL is a TweetDetail endpoint
 */
export function isTweetDetailEndpoint(url: string, pattern?: string): boolean {
  const searchPattern = pattern || GRAPHQL_PATTERNS.tweetDetail;
  if (!isGraphQLRequest(url)) {
    return false;
  }
  return (
    url.includes(searchPattern) ||
    url.includes(GRAPHQL_PATTERNS.tweetResultByRestId)
  );
}

// ============================================================================
// Response Validation
// ============================================================================

/**
 * Check if a response is JSON
 */
export function isJsonResponse(contentType: string | null): boolean {
  if (!contentType) {
    return false;
  }
  return contentType.includes('application/json');
}

/**
 * Check if a response is successful (2xx status)
 */
export function isSuccessfulResponse(status: number): boolean {
  return status >= 200 && status < 300;
}

/**
 * Validate that a response is a valid GraphQL response
 */
export function isValidGraphQLResponse(data: unknown): boolean {
  if (!data || typeof data !== 'object') {
    return false;
  }

  const obj = data as Record<string, unknown>;

  // Check for standard GraphQL response structure
  return 'data' in obj || 'errors' in obj;
}

// ============================================================================
// URL Parsing Helpers
// ============================================================================

/**
 * Extract tweet ID from a tweet URL
 */
export function extractTweetIdFromUrl(url: string): string | null {
  const match = url.match(/\/status\/(\d+)/);
  return match ? match[1] : null;
}

/**
 * Build a tweet URL from an ID
 */
export function buildTweetUrl(tweetId: string): string {
  return `https://x.com/i/status/${tweetId}`;
}

/**
 * Build the bookmarks page URL
 */
export function getBookmarksUrl(): string {
  return 'https://x.com/i/bookmarks';
}

// ============================================================================
// Request Headers
// ============================================================================

/**
 * Essential headers that should be present in authenticated requests
 */
export const REQUIRED_HEADERS = [
  'x-csrf-token',
  'authorization',
] as const;

/**
 * Check if a request has the required authentication headers
 */
export function hasAuthHeaders(headers: Record<string, string>): boolean {
  return REQUIRED_HEADERS.every(
    header => header in headers && !!headers[header]
  );
}
