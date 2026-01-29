/**
 * Request Interceptor Module
 * Inspired by Huntly's clean approach to intercepting XHR/Fetch requests
 */

export type RequestCategory =
  | "bookmarks"
  | "timeline"
  | "userTweets"
  | "userMedia"
  | "likes"
  | "tweetDetail"
  | "unknown";

export interface InterceptedRequest {
  category: RequestCategory;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

export interface InterceptedResponse {
  category: RequestCategory;
  url: string;
  status: number;
  text: string;
  request: InterceptedRequest;
}

type ResponseHandler = (response: InterceptedResponse) => void;

interface UrlPattern {
  pattern: RegExp;
  category: RequestCategory;
}

// URL patterns for X/Twitter GraphQL endpoints
const URL_PATTERNS: UrlPattern[] = [
  { pattern: /graphql\/.+\/Bookmarks(\?|$)/i, category: "bookmarks" },
  { pattern: /graphql\/.+\/.+Timeline(\?|$)/i, category: "timeline" },
  { pattern: /graphql\/.+\/UserTweets(\?|$)/i, category: "userTweets" },
  { pattern: /graphql\/.+\/UserMedia(\?|$)/i, category: "userMedia" },
  { pattern: /graphql\/.+\/UserTweetsAndReplies(\?|$)/i, category: "userTweets" },
  { pattern: /graphql\/.+\/Likes(\?|$)/i, category: "likes" },
  { pattern: /graphql\/.+\/TweetDetail(\?|$)/i, category: "tweetDetail" },
];

function matchCategory(url: string): RequestCategory | null {
  for (const { pattern, category } of URL_PATTERNS) {
    if (pattern.test(url)) {
      return category;
    }
  }
  return null;
}

function extractHeaders(headers: Headers | Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};

  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      const k = key.toLowerCase();
      if (k === "authorization" || k === "content-type" || k.startsWith("x-")) {
        result[k] = value;
      }
    });
  } else {
    for (const [key, value] of Object.entries(headers)) {
      const k = key.toLowerCase();
      if (k === "authorization" || k === "content-type" || k.startsWith("x-")) {
        result[k] = value;
      }
    }
  }

  return result;
}

/**
 * Request Interceptor - hooks into XHR and Fetch to capture GraphQL responses
 */
export class RequestInterceptor {
  private handler: ResponseHandler | null = null;
  private originalXhrOpen: typeof XMLHttpRequest.prototype.open | null = null;
  private originalFetch: typeof window.fetch | null = null;
  private enabled = false;

  /**
   * Enable interception with a response handler
   */
  enable(handler: ResponseHandler): void {
    if (this.enabled) return;
    this.enabled = true;
    this.handler = handler;

    this.hookXhr();
    this.hookFetch();

    console.log("[RequestInterceptor] Enabled");
  }

  /**
   * Disable interception and restore original functions
   */
  disable(): void {
    if (!this.enabled) return;
    this.enabled = false;

    if (this.originalXhrOpen) {
      XMLHttpRequest.prototype.open = this.originalXhrOpen;
      this.originalXhrOpen = null;
    }

    if (this.originalFetch) {
      window.fetch = this.originalFetch;
      this.originalFetch = null;
    }

    this.handler = null;
    console.log("[RequestInterceptor] Disabled");
  }

  /**
   * Check if a URL matches any known category
   */
  static matchCategory(url: string): RequestCategory | null {
    return matchCategory(url);
  }

  /**
   * Check if a URL is a GraphQL endpoint
   */
  static isGraphqlUrl(url: string): boolean {
    return url.includes("/i/api/graphql/");
  }

  private hookXhr(): void {
    this.originalXhrOpen = XMLHttpRequest.prototype.open;
    const self = this;

    XMLHttpRequest.prototype.open = function(
      method: string,
      url: string | URL,
      async: boolean = true,
      username?: string | null,
      password?: string | null
    ) {
      const urlStr = url.toString();
      const category = matchCategory(urlStr);

      // Store request info on the XHR instance
      (this as any)._interceptorData = {
        method,
        url: urlStr,
        category,
        headers: {} as Record<string, string>,
        body: undefined as string | undefined,
      };

      // Hook setRequestHeader to capture headers
      const originalSetHeader = this.setRequestHeader.bind(this);
      this.setRequestHeader = function(name: string, value: string) {
        const data = (this as any)._interceptorData;
        if (data) {
          data.headers[name.toLowerCase()] = value;
        }
        return originalSetHeader(name, value);
      };

      // Hook send to capture body and response
      const originalSend = this.send.bind(this);
      this.send = function(body?: Document | XMLHttpRequestBodyInit | null) {
        const data = (this as any)._interceptorData;

        if (data && typeof body === "string") {
          data.body = body;
        }

        // Only add listener if we have a matching category
        if (data?.category && self.handler) {
          this.addEventListener("load", function() {
            if (this.responseType === "" || this.responseType === "text" || this.responseType === "json") {
              try {
                const response: InterceptedResponse = {
                  category: data.category,
                  url: this.responseURL || data.url,
                  status: this.status,
                  text: this.responseText,
                  request: {
                    category: data.category,
                    url: data.url,
                    method: data.method,
                    headers: extractHeaders(data.headers),
                    body: data.body,
                  },
                };
                self.handler!(response);
              } catch (err) {
                console.warn("[RequestInterceptor] XHR handler error:", err);
              }
            }
          }, { once: true });
        }

        return originalSend(body);
      };

      // Call original open
      return self.originalXhrOpen!.apply(this, [method, url, async, username, password] as any);
    };
  }

  private hookFetch(): void {
    this.originalFetch = window.fetch.bind(window);
    const self = this;

    window.fetch = async function(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      let request: Request;
      try {
        request = new Request(input, init);
      } catch {
        return self.originalFetch!(input as any, init as any);
      }

      const url = request.url;
      const category = matchCategory(url);

      // Capture body for POST requests
      let bodyText: string | undefined;
      if (category && request.method.toUpperCase() === "POST") {
        try {
          bodyText = await request.clone().text();
        } catch {
          bodyText = undefined;
        }
      }

      // Call original fetch
      const response = await self.originalFetch!(request);

      // Handle response if category matches
      if (category && self.handler) {
        try {
          const contentType = response.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const text = await response.clone().text();
            const intercepted: InterceptedResponse = {
              category,
              url: response.url || url,
              status: response.status,
              text,
              request: {
                category,
                url,
                method: request.method,
                headers: extractHeaders(request.headers),
                body: bodyText,
              },
            };
            self.handler(intercepted);
          }
        } catch (err) {
          console.warn("[RequestInterceptor] Fetch handler error:", err);
        }
      }

      return response;
    };
  }
}

/**
 * Build a request template from an intercepted request
 * Used for replaying requests with different parameters
 */
export function buildRequestTemplate(request: InterceptedRequest): {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
} {
  return {
    method: request.method.toUpperCase() as "GET" | "POST",
    url: request.url,
    headers: request.headers,
    body: request.body,
  };
}
