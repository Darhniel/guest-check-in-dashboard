'use client';

import { useParams, useRouter } from 'next/navigation';
import type { OrganizerDetail } from '@/types';
import { useApiQuery } from '@/hooks/useApi';
import { PageHeader } from '@/components/layout/PageHeader';
import { ErrorState } from '@/components/common/ErrorState';
import { Skeleton } from '@/components/common/Skeleton';
import { Button } from '@/components/ui/button';
import { OrganizerForm } from '@/components/organizers/OrganizerForm';

export default function EditOrganizerPage() {
    const params = useParams();
    const router = useRouter();
    const id = Array.isArray(params.id) ? params.id[0] : params.id;
    const { data: organizer, loading, error, refetch } =
        useApiQuery<OrganizerDetail>(id ? `/organizers/${id}/` : null);

    if (loading) {
        return (
            <div className="space-y-5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-9 w-64 max-w-full" />
                <Skeleton className="h-4 w-96 max-w-full" />
                <Skeleton className="h-[260px] rounded-xl" />
                <Skeleton className="h-[460px] rounded-xl" />
            </div>
        );
    }

    if (error) {
        return (
            <div className="space-y-5">
                <PageHeader
                    backHref="/dashboard/organizers"
                    backLabel="All organizers"
                    title="Edit organizer"
                    description="We couldn't load this organizer."
                />
                <ErrorState description={error} onRetry={() => void refetch()} />
                <Button
                    variant="outline"
                    onClick={() => router.push('/dashboard/organizers')}
                >
                    Back to organizers
                </Button>
            </div>
        );
    }

    if (!organizer) return null;

    return (
        <div className="space-y-5 sm:space-y-6">
            <div className="animate-enter">
                <PageHeader
                    backHref="/dashboard/organizers"
                    backLabel="All organizers"
                    eyebrow="Edit"
                    title={organizer.name}
                    description="Changes reach the app on its next recipe refresh. Existing events keep using this organizer."
                />
            </div>
            <OrganizerForm organizer={organizer} />
        </div>
    );
}
