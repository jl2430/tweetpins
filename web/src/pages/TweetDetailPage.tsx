import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useTweetDetail } from '../hooks/useTweet';
import { TweetCard } from '../components/tweets/TweetCard';
import { Button } from '../components/ui/button';
import { Skeleton } from '../components/ui/skeleton';

export default function TweetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error } = useTweetDetail(id!);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-48" />
        <div className="space-y-4">
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-6">
        <Button variant="outline" onClick={() => navigate(-1)} className="shadow-sm hover:shadow-md">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div className="rounded-lg border border-destructive bg-destructive/10 p-8 text-center">
          <h3 className="font-semibold text-destructive mb-2">Tweet not found</h3>
          <p className="text-sm text-muted-foreground">
            {error instanceof Error ? error.message : 'The tweet you are looking for does not exist.'}
          </p>
        </div>
      </div>
    );
  }

  const { tweet, quotedTweet } = data;

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <Button variant="outline" onClick={() => navigate(-1)} className="shadow-sm hover:shadow-md">
        <ArrowLeft className="h-4 w-4 mr-2" />
        Back
      </Button>

      {/* Main Tweet */}
      <div className="rounded-xl border bg-card p-6">
        <TweetCard tweet={tweet} quotedTweet={quotedTweet} />
      </div>
    </div>
  );
}
