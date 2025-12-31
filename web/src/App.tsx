import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import { ThemeProvider } from './contexts/ThemeProvider';
import { AppLayout } from './components/layout/AppLayout';
import BookmarksPage from './pages/BookmarksPage';
import BookmarkDetailPage from './pages/BookmarkDetailPage';
import TweetDetailPage from './pages/TweetDetailPage';

function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<AppLayout />}>
              <Route index element={<BookmarksPage />} />
              <Route path="bookmarks/:id" element={<BookmarkDetailPage />} />
              <Route path="tweets/:id" element={<TweetDetailPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
