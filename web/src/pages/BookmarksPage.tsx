import { useState } from 'react';
import { useBookmarks } from '../hooks/useBookmarks';
import { useDebounce } from '../hooks/useDebounce';
import { SearchBar } from '../components/bookmarks/SearchBar';
import { BookmarkList } from '../components/bookmarks/BookmarkList';

const PAGE_SIZE = 50;

export default function BookmarksPage() {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<'bookmarkedAt' | 'createdAt'>('bookmarkedAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);

  const debouncedSearch = useDebounce(searchTerm, 500);

  const { data, isLoading, error } = useBookmarks({
    search: debouncedSearch,
    sortBy,
    sortOrder,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });

  const pagination = data?.pagination;
  const totalPages = pagination ? Math.ceil(pagination.total / PAGE_SIZE) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Bookmarks</h1>
          <p className="text-muted-foreground mt-1">
            {pagination?.total ? `${pagination.total} bookmark${pagination.total !== 1 ? 's' : ''} found` : 'Browse your saved tweets'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
          <div className="w-full sm:w-64">
            <SearchBar
              value={searchTerm}
              onChange={(value) => {
                setSearchTerm(value);
                setPage(0);
              }}
              placeholder="Search bookmarks..."
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as 'bookmarkedAt' | 'createdAt');
              setPage(0);
            }}
            className="px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="bookmarkedAt">收藏时间</option>
            <option value="createdAt">发布时间</option>
          </select>
          <select
            value={sortOrder}
            onChange={(e) => {
              setSortOrder(e.target.value as 'asc' | 'desc');
              setPage(0);
            }}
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
        <>
          <BookmarkList bookmarks={data?.data || []} isLoading={isLoading} />

          {/* Pagination controls */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-4">
              <button
                onClick={() => setPage(p => Math.max(0, p - 1))}
                disabled={page === 0 || isLoading}
                className="px-3 py-1.5 text-sm rounded-md border border-input bg-background hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed"
              >
                上一页
              </button>
              <span className="text-sm text-muted-foreground px-2">
                {page + 1} / {totalPages}
              </span>
              <button
                onClick={() => setPage(p => p + 1)}
                disabled={!pagination?.hasMore || isLoading}
                className="px-3 py-1.5 text-sm rounded-md border border-input bg-background hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed"
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
