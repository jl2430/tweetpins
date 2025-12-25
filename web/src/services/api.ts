import axios from 'axios';

// API client instance
export const apiClient = axios.create({
  baseURL: 'http://localhost:3001/api',
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 10000,
});

// Request interceptor for logging
apiClient.interceptors.request.use(
  (config) => {
    console.log(`[API] ${config.method?.toUpperCase()} ${config.url}`);
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor for error handling
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    console.error('[API Error]', error.response?.data || error.message);
    return Promise.reject(error);
  }
);

// API endpoints
export const bookmarksApi = {
  getAll: async (search?: string, sortBy?: string, sortOrder?: string) => {
    const params: Record<string, string> = {};
    if (search) params.search = search;
    if (sortBy) params.sortBy = sortBy;
    if (sortOrder) params.sortOrder = sortOrder;

    const response = await apiClient.get('/bookmarks', { params });
    return response.data;
  },

  getById: async (id: string) => {
    const response = await apiClient.get(`/bookmarks/${id}`);
    return response.data;
  },
};

export const statsApi = {
  get: async () => {
    const response = await apiClient.get('/stats');
    return response.data;
  },
};

export const tweetsApi = {
  getById: async (id: string) => {
    const response = await apiClient.get(`/tweets/${id}`);
    return response.data;
  },
};
