'use client';

import Link from 'next/link';
import { Building2, Pencil, Plus } from 'lucide-react';
import type { OrganizerSummary } from '@/types';
import { useApiQuery } from '@/hooks/useApi';
import { useUser } from '@/components/layout/UserProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { Skeleton } from '@/components/common/Skeleton';
import { Button } from '@/components/ui/button';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { isFullAdmin } from '@/lib/roles';

export default function OrganizersPage() {
    const user = useUser();
    const canManage = isFullAdmin(user);
    const { data, loading, error, refetch } = useApiQuery<OrganizerSummary[]>(
        canManage ? '/organizers/?include_inactive=1' : '/organizers/'
    );

    const organizers = data ?? [];
    const activeCount = organizers.filter(
        (organizer) => organizer.is_active
    ).length;

    const createButton = (
        <Button render={<Link href="/dashboard/organizers/new" />}>
            <Plus className="size-4" />
            Add organizer
        </Button>
    );

    return (
        <div className="space-y-5 sm:space-y-6">
            <div className="animate-enter">
                <PageHeader
                    eyebrow="Configuration"
                    title="Organizers"
                    description={
                        <>
                            {organizers.length}{' '}
                            {organizers.length === 1 ? 'organizer' : 'organizers'}{' '}
                            · {activeCount} active · the app picks up recipe
                            changes from the backend
                        </>
                    }
                    actions={canManage ? createButton : undefined}
                />
            </div>

            {error ? (
                <ErrorState description={error} onRetry={() => void refetch()} />
            ) : loading ? (
                <Skeleton className="h-[220px] rounded-xl" />
            ) : organizers.length === 0 ? (
                <EmptyState
                    icon={<Building2 />}
                    title="No organizers yet"
                    description="Add an organizer with its API recipe, then bind an event to it. The app loads the recipe from this backend, so no new build is needed."
                    action={canManage ? createButton : undefined}
                />
            ) : (
                <div className="overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-border">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Organizer</TableHead>
                                <TableHead className="hidden sm:table-cell">
                                    API base URL
                                </TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">
                                    Actions
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {organizers.map((organizer) => (
                                <TableRow key={organizer.id}>
                                    <TableCell>
                                        <p className="text-[13px] font-medium">
                                            {organizer.name}
                                        </p>
                                        <p className="font-mono text-[11px] text-muted-foreground">
                                            {organizer.slug}
                                        </p>
                                    </TableCell>
                                    <TableCell className="hidden max-w-[340px] truncate font-mono text-[11.5px] text-muted-foreground sm:table-cell">
                                        {organizer.api_base_url}
                                    </TableCell>
                                    <TableCell>
                                        <StatusBadge
                                            label={
                                                organizer.is_active
                                                    ? 'Active'
                                                    : 'Inactive'
                                            }
                                            tone={
                                                organizer.is_active
                                                    ? 'success'
                                                    : 'neutral'
                                            }
                                        />
                                    </TableCell>
                                    <TableCell className="text-right">
                                        {canManage ? (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                render={
                                                    <Link
                                                        href={`/dashboard/organizers/${organizer.id}/edit`}
                                                    />
                                                }
                                            >
                                                <Pencil className="size-3.5" />
                                                Edit
                                            </Button>
                                        ) : null}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            )}

            {!canManage ? (
                <p className="text-[11.5px] text-muted-foreground">
                    Supervisors can review organizers but cannot add or change
                    them.
                </p>
            ) : null}
        </div>
    );
}
