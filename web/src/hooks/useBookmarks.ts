import { useQuery } from '@tanstack/react-query';
import { bookmarksApi } from '../services/api';
import type { PaginationParams } from '../services/api';

export function useBookmarks(params: PaginationParams = {}) {
  return useQuery({
    queryKey: ['bookmarks', params.search, params.sortBy, params.sortOrder, params.limit, params.offset],
    queryFn: () => bookmarksApi.getAll(params),
  });
}

export function useBookmarkDetail(id: string) {
  return useQuery({
    queryKey: ['bookmark', id],
    queryFn: () => bookmarksApi.getById(id),
    enabled: !!id,
  });
}
