import axios from "axios";

// API client instance
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3001/api";

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
  timeout: 30000,
});

// Request interceptor for logging
apiClient.interceptors.request.use(
  (config) => {
    console.log(`[API] ${config.method?.toUpperCase()} ${config.url}`);
    return config;
  },
  (error) => {
    return Promise.reject(error);
  },
);

// Response interceptor for error handling
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    console.error("[API Error]", error.response?.data || error.message);
    return Promise.reject(error);
  },
);

// API endpoints
export interface PaginationParams {
  search?: string;
  sortBy?: string;
  sortOrder?: string;
  limit?: number;
  offset?: number;
}

export const bookmarksApi = {
  getAll: async (params: PaginationParams = {}) => {
    const queryParams: Record<string, string | number> = {};
    if (params.search) queryParams.search = params.search;
    if (params.sortBy) queryParams.sortBy = params.sortBy;
    if (params.sortOrder) queryParams.sortOrder = params.sortOrder;
    if (params.limit) queryParams.limit = params.limit;
    if (params.offset !== undefined) queryParams.offset = params.offset;

    const response = await apiClient.get("/bookmarks", { params: queryParams });
    return response.data;
  },

  getById: async (id: string) => {
    const response = await apiClient.get(`/bookmarks/${id}`);
    return response.data;
  },
};

export const statsApi = {
  get: async () => {
    const response = await apiClient.get("/stats");
    return response.data;
  },
};

export const tweetsApi = {
  getById: async (id: string) => {
    const response = await apiClient.get(`/tweets/${id}`);
    return response.data;
  },
};
