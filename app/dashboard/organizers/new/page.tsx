import { PageHeader } from '@/components/layout/PageHeader';
import { OrganizerForm } from '@/components/organizers/OrganizerForm';

export default function NewOrganizerPage() {
    return (
        <div className="space-y-5 sm:space-y-6">
            <div className="animate-enter">
                <PageHeader
                    backHref="/dashboard/organizers"
                    backLabel="All organizers"
                    eyebrow="New"
                    title="Add organizer"
                    description="Describe the organizer's API as a recipe. The app loads it from this backend, so events on a new host work without a new build."
                />
            </div>
            <OrganizerForm />
        </div>
    );
}
