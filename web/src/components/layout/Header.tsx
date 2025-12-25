import { Link } from 'react-router-dom';
import { Bookmark, BarChart3, Sun, Moon } from 'lucide-react';
import { useStats } from '../../hooks/useStats';
import { useTheme } from '../../contexts/ThemeContext';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';

export function Header() {
  const { data: stats } = useStats();
  const { theme, setTheme, resolvedTheme } = useTheme();

  const toggleTheme = () => {
    if (resolvedTheme === 'dark') {
      setTheme('light');
    } else {
      setTheme('dark');
    }
  };

  return (
    <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container flex h-16 items-center justify-between">
        <div className="flex items-center gap-6">
          <Link to="/" className="flex items-center gap-2 font-semibold text-lg">
            <Bookmark className="h-5 w-5 text-primary" />
            <span>X Bookmarks</span>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm">
            <Link
              to="/"
              className="transition-colors hover:text-foreground/80 text-foreground/60"
            >
              Bookmarks
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-4">
          {stats && (
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <div className="flex items-center gap-1.5">
                <Bookmark className="h-4 w-4" />
                <span className="hidden sm:inline">Bookmarks:</span>
                <Badge variant="secondary">{stats.totalBookmarks}</Badge>
              </div>
              <div className="flex items-center gap-1.5">
                <BarChart3 className="h-4 w-4" />
                <span className="hidden sm:inline">Tweets:</span>
                <Badge variant="secondary">{stats.totalTweets}</Badge>
              </div>
            </div>
          )}

          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            title={resolvedTheme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="h-5 w-5" />
            ) : (
              <Moon className="h-5 w-5" />
            )}
          </Button>
        </div>
      </div>
    </header>
  );
}
