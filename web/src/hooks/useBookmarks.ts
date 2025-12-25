import { useQuery } from '@tanstack/react-query';
import { bookmarksApi } from '../services/api';

export function useBookmarks(search?: string, sortBy?: string, sortOrder?: string) {
  return useQuery({
    queryKey: ['bookmarks', search, sortBy, sortOrder],
    queryFn: () => bookmarksApi.getAll(search, sortBy, sortOrder),
  });
}

export function useBookmarkDetail(id: string) {
  return useQuery({
    queryKey: ['bookmark', id],
    queryFn: () => bookmarksApi.getById(id),
    enabled: !!id,
  });
}
