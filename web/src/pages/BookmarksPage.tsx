import { useState } from 'react';
import { useBookmarks } from '../hooks/useBookmarks';
import { useDebounce } from '../hooks/useDebounce';
import { SearchBar } from '../components/bookmarks/SearchBar';
import { BookmarkList } from '../components/bookmarks/BookmarkList';

export default function BookmarksPage() {
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebounce(searchTerm, 500);

  const { data, isLoading, error } = useBookmarks(debouncedSearch);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Bookmarks</h1>
          <p className="text-muted-foreground mt-1">
            {data?.total ? `${data.total} bookmark${data.total !== 1 ? 's' : ''} found` : 'Browse your saved tweets'}
          </p>
        </div>
        <div className="w-full md:w-96">
          <SearchBar
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search bookmarks..."
          />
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
