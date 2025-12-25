import { useState } from 'react';
import { useBookmarks } from '../hooks/useBookmarks';
import { useDebounce } from '../hooks/useDebounce';
import { SearchBar } from '../components/bookmarks/SearchBar';
import { BookmarkList } from '../components/bookmarks/BookmarkList';

export default function BookmarksPage() {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<'bookmarkedAt' | 'createdAt'>('bookmarkedAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const debouncedSearch = useDebounce(searchTerm, 500);

  const { data, isLoading, error } = useBookmarks(debouncedSearch, sortBy, sortOrder);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Bookmarks</h1>
          <p className="text-muted-foreground mt-1">
            {data?.total ? `${data.total} bookmark${data.total !== 1 ? 's' : ''} found` : 'Browse your saved tweets'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
          <div className="w-full sm:w-64">
            <SearchBar
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder="Search bookmarks..."
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'bookmarkedAt' | 'createdAt')}
            className="px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="bookmarkedAt">收藏时间</option>
            <option value="createdAt">发布时间</option>
          </select>
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
            className="px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="desc">倒序</option>
            <option value="asc">正序</option>
          </select>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive bg-destructive/10 p-6 text-center">
          <h3 className="font-semibold text-destructive mb-2">Error loading bookmarks</h3>
          <p className="text-sm text-muted-foreground">
            {error instanceof Error ? error.message : 'An unknown error occurred'}
          </p>
        </div>
      ) : (
        <BookmarkList bookmarks={data?.data || []} isLoading={isLoading} />
      )}
    </div>
  );
}
