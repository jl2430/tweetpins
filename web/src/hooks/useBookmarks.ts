import { useQuery } from '@tanstack/react-query';
import { bookmarksApi } from '../services/api';

export function useBookmarks(search?: string) {
  return useQuery({
    queryKey: ['bookmarks', search],
    queryFn: () => bookmarksApi.getAll(search),
  });
}

export function useBookmarkDetail(id: string) {
  return useQuery({
    queryKey: ['bookmark', id],
    queryFn: () => bookmarksApi.getById(id),
    enabled: !!id,
  });
}
