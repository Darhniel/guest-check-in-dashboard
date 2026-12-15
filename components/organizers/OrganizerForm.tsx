'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, Building2, Loader2, Lock } from 'lucide-react';
import { api } from '@/lib/api';
import type { OrganizerDetail } from '@/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { toast } from '@/components/ui/toast';

/**
 * Starter recipe for a new organizer (schema v2). `organizer`, `database` and
 * `api.base_url` are filled in from the fields above, so this only describes
 * how the API behaves. Replace the paths to match the host. Every v2 block
 * beyond `schema_version` is optional; v1 recipes stay valid and editable.
 */
const RECIPE_TEMPLATE = {
    schema_version: 2,
    api: {
        auth: { type: 'none' },
    },
    capabilities: {
        staff: false,
        gifts: false,
        roster_search: true,
    },
    accreditation: { scope: 'lifetime', unique: true },
    roster: {
        path: '/guests/',
        pagination: 'limit_offset',
        page_size: 200,
        limit_param: 'limit',
        offset_param: 'offset',
        items_path: 'guests',
        total_path: 'total',
    },
    search: {
        mode: 'server',
        path: '/accreditation/search/',
        query_param: 'q',
        min_length: 2,
        field_params: {
            q: 'q',
            unique_code: 'unique_code',
            name: 'name',
        },
    },
    mapping: {
        guest: {
            id: 'id',
            name: 'name',
            code: 'unique_code',
        },
    },
    code: { field: 'unique_code', aliases: ['code'] },
    endpoints: {
        scan: {
            method: 'POST',
            path: '/accreditation/scan/',
            body: { unique_code: '{code}' },
        },
        manual: {
            method: 'POST',
            path: '/accreditation/',
            body: { guest_id: '{guest_id}' },
        },
        gift: null,
        gift_status: null,
        staff_list: null,
        staff_lookup: null,
        staff_accredit: null,
    },
    responses: {
        guest_path: 'guest',
        message_path: 'message',
        already_status: [409],
        already_codes: ['is_already_accredited'],
        conflict_codes: [],
    },
    time: {
        timezone: 'Africa/Lagos',
        utc_offset_minutes: 60,
        date_format: 'dd/mm/yyyy',
    },
};

type RecipeObject = Record<string, unknown>;
type AuthType = 'none' | 'bearer' | 'api_key' | 'basic';

const AUTH_TYPE_OPTIONS: { value: AuthType; label: string }[] = [
    { value: 'none', label: 'None' },
    { value: 'bearer', label: 'Bearer token' },
    { value: 'api_key', label: 'API key' },
    { value: 'basic', label: 'Basic (username & password)' },
];

const isRecord = (value: unknown): value is RecipeObject =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isAuthType = (value: string): value is AuthType =>
    AUTH_TYPE_OPTIONS.some((option) => option.value === value);

function readRecipeAuth(recipe: RecipeObject | null): {
    type: AuthType;
    auth: RecipeObject;
} {
    const api = isRecord(recipe?.api) ? recipe.api : null;
    const rawAuth = isRecord(api?.auth) ? api.auth : null;
    const type =
        rawAuth && typeof rawAuth.type === 'string' && isAuthType(rawAuth.type)
            ? rawAuth.type
            : 'none';
    return { type, auth: rawAuth ?? {} };
}

function authString(auth: RecipeObject, key: string): string {
    const value = auth[key];
    return typeof value === 'string' ? value : '';
}

/**
 * The device keeps one SQLite file per organizer, so the filename is derived
 * from the slug: a new organizer can never inherit the template's filename and
 * mix its roster and queue with another host's.
 */
function databaseForSlug(slug: string) {
    const key = slug.trim() || 'new-organizer';
    return {
        key,
        filename: `guest_accreditation_${key.replace(/-/g, '_')}.db`,
    };
}

function defaultRecipe(slug: string) {
    return { ...RECIPE_TEMPLATE, database: databaseForSlug(slug) };
}

const formSchema = z.object({
    name: z.string().trim().min(2, 'Give the organizer a name.'),
    slug: z
        .string()
        .trim()
        .min(2, 'Add a slug.')
        .regex(
            /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
            'Use lowercase letters, numbers, and single dashes.'
        ),
    api_base_url: z
        .string()
        .trim()
        .min(1, 'Enter the API base URL.')
        .refine(
            (value) => /^https?:\/\/\S+$/i.test(value),
            'Enter a full URL starting with http:// or https://.'
        ),
    is_active: z.boolean(),
    recipe: z.string().superRefine((value, context) => {
        try {
            const parsed: unknown = JSON.parse(value);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                context.addIssue({
                    code: 'custom',
                    message: 'The recipe must be a JSON object.',
                });
            }
        } catch {
            context.addIssue({
                code: 'custom',
                message: 'The recipe is not valid JSON.',
            });
        }
    }),
});

type FormData = z.infer<typeof formSchema>;

function fieldError(message?: string) {
    return message ? (
        <p role="alert" className="text-[11.5px] text-destructive">
            {message}
        </p>
    ) : null;
}

export function OrganizerForm({ organizer }: { organizer?: OrganizerDetail }) {
    const isEditing = Boolean(organizer);
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    // Events address the app through this organizer's slug, so the backend
    // refuses to rename one that events are already bound to.
    const eventCount = organizer?.event_count ?? 0;
    const slugLocked = eventCount > 0;

    const {
        register,
        control,
        handleSubmit,
        setValue,
        getValues,
        formState: { errors },
    } = useForm<FormData>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            name: organizer?.name ?? '',
            slug: organizer?.slug ?? '',
            api_base_url: organizer?.api_base_url ?? '',
            is_active: organizer?.is_active ?? true,
            recipe: JSON.stringify(
                organizer?.recipe?.database
                    ? organizer.recipe
                    : defaultRecipe(organizer?.slug ?? ''),
                null,
                2
            ),
        },
    });

    const isActive = useWatch({ control, name: 'is_active' });
    const recipeText = useWatch({ control, name: 'recipe' }) ?? '';
    const parsedRecipe = useMemo<RecipeObject | null>(() => {
        try {
            const parsed: unknown = JSON.parse(recipeText);
            return isRecord(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }, [recipeText]);

    const authState = useMemo(() => readRecipeAuth(parsedRecipe), [parsedRecipe]);
    const authType = authState.type;
    const auth = authState.auth;
    const authLabel =
        authType === 'none'
            ? 'No auth'
            : (AUTH_TYPE_OPTIONS.find((option) => option.value === authType)
                  ?.label ?? authType);

    const schemaBadge = useMemo(() => {
        if (!parsedRecipe) {
            return { label: 'Invalid JSON', variant: 'destructive' as const };
        }
        if (parsedRecipe.schema_version === undefined) {
            return { label: 'Schema v1 (default)', variant: 'neutral' as const };
        }
        if (typeof parsedRecipe.schema_version === 'number') {
            return {
                label: `Schema v${parsedRecipe.schema_version}`,
                variant:
                    parsedRecipe.schema_version === 2
                        ? ('info' as const)
                        : ('neutral' as const),
            };
        }
        return { label: 'Unknown schema', variant: 'destructive' as const };
    }, [parsedRecipe]);

    const schemaNote = useMemo(() => {
        if (!parsedRecipe) {
            return 'Fix the recipe JSON to see its schema version and API authentication.';
        }
        if (parsedRecipe.schema_version === undefined) {
            return 'No schema_version is set, so the backend reads this recipe as schema v1. Add "schema_version": 2 only when you need optional v2 blocks.';
        }
        if (parsedRecipe.schema_version === 1) {
            return 'Schema v1 recipe. Existing v1 recipes stay valid; add "schema_version": 2 to opt into optional v2 blocks.';
        }
        if (parsedRecipe.schema_version === 2) {
            return 'Schema v2 recipe. Every v2 block beyond schema_version is optional.';
        }
        return 'Unsupported schema_version. Use 1 or 2.';
    }, [parsedRecipe]);

    const updateRecipe = (updater: (recipe: RecipeObject) => void) => {
        let parsed: unknown;
        try {
            parsed = JSON.parse(getValues('recipe'));
        } catch {
            return;
        }
        if (!isRecord(parsed)) return;
        updater(parsed);
        setValue('recipe', JSON.stringify(parsed, null, 2), {
            shouldDirty: true,
            shouldValidate: true,
        });
    };

    const updateAuth = (updater: (draft: RecipeObject) => void) => {
        updateRecipe((recipe) => {
            const api = isRecord(recipe.api) ? { ...recipe.api } : {};
            const draft = isRecord(api.auth) ? { ...api.auth } : {};
            updater(draft);
            api.auth = draft;
            recipe.api = api;
        });
    };

    const changeAuthType = (nextType: AuthType) => {
        updateAuth((draft) => {
            const prevType = draft.type;
            const token = prevType === 'bearer' ? authString(draft, 'token') : '';
            const apiKeyIn =
                prevType === 'api_key' && draft.in === 'query'
                    ? 'query'
                    : 'header';
            const apiKeyName =
                prevType === 'api_key' ? authString(draft, 'name') : '';
            const apiKeyToken =
                prevType === 'api_key' ? authString(draft, 'token') : '';
            const username =
                prevType === 'basic' ? authString(draft, 'username') : '';
            const password =
                prevType === 'basic' ? authString(draft, 'password') : '';

            for (const key of Object.keys(draft)) delete draft[key];
            if (nextType === 'none') {
                draft.type = 'none';
            } else if (nextType === 'bearer') {
                draft.type = 'bearer';
                draft.token = token;
            } else if (nextType === 'api_key') {
                draft.type = 'api_key';
                draft.in = apiKeyIn;
                draft.name = apiKeyName || 'X-API-Key';
                draft.token = apiKeyToken;
            } else {
                draft.type = 'basic';
                draft.username = username;
                draft.password = password;
            }
        });
    };

    // The slug whose derived database block is currently in the recipe text.
    const derivedSlug = useRef(organizer?.slug ?? '');
    const slugRegistration = register('slug');

    const syncDatabaseWithSlug = (nextSlug: string) => {
        if (!nextSlug.trim()) return;

        let parsed: unknown;
        try {
            parsed = JSON.parse(getValues('recipe'));
        } catch {
            return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return;
        }

        const recipe = parsed as Record<string, unknown>;
        const database = recipe.database;
        const isDerived =
            !database ||
            (typeof database === 'object' &&
                !Array.isArray(database) &&
                (database as Record<string, unknown>).filename ===
                    databaseForSlug(derivedSlug.current).filename);
        // A hand-written filename belongs to the user; only keep the derived
        // one in step with the slug.
        if (!isDerived) return;

        recipe.database = databaseForSlug(nextSlug);
        derivedSlug.current = nextSlug;
        setValue('recipe', JSON.stringify(recipe, null, 2), {
            shouldDirty: true,
        });
    };

    const onSubmit = async (data: FormData) => {
        setLoading(true);
        setError('');

        try {
            const { recipe, ...fields } = data;
            const payload = JSON.parse(recipe) as Record<string, unknown>;
            if (!isEditing) {
                // Derive on create regardless of the text, so a copied recipe
                // can never point two organizers at one database file.
                payload.database = databaseForSlug(fields.slug);
            }
            await api(
                isEditing && organizer
                    ? `/organizers/${organizer.id}/`
                    : '/organizers/',
                {
                    method: isEditing ? 'PATCH' : 'POST',
                    body: JSON.stringify({ ...fields, recipe: payload }),
                }
            );

            toast.add({
                type: 'success',
                title: isEditing ? 'Organizer updated' : 'Organizer created',
                description: isEditing
                    ? `${data.name} has been updated. The app picks up recipe changes on its next refresh.`
                    : `${data.name} is ready. Bind an event to it to start using it.`,
            });
            router.push('/dashboard/organizers');
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : isEditing
                      ? 'We could not update this organizer. Please try again.'
                      : 'We could not create this organizer. Please try again.'
            );
        } finally {
            setLoading(false);
        }
    };

    return (
        <form
            onSubmit={handleSubmit(onSubmit)}
            className="mx-auto max-w-5xl space-y-4"
        >
            <section className="overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-border">
                <div className="flex items-start gap-3 border-b border-border px-4 py-4 sm:px-5">
                    <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                        <Building2 className="size-3.5" />
                    </span>
                    <div>
                        <h2 className="text-[14px] font-semibold">Organizer</h2>
                        <p className="mt-0.5 text-[12px] text-muted-foreground">
                            Which event API serves this organizer&apos;s roster
                            and accreditation.
                        </p>
                    </div>
                </div>
                <div className="space-y-4 p-4 sm:p-5">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                            <Label htmlFor="name">
                                Name
                                <span className="text-destructive">*</span>
                            </Label>
                            <Input
                                id="name"
                                placeholder="Ofada Rice Day 8.0"
                                aria-invalid={Boolean(errors.name)}
                                {...register('name')}
                            />
                            {fieldError(errors.name?.message)}
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="slug">
                                Slug
                                <span className="text-destructive">*</span>
                            </Label>
                            <Input
                                id="slug"
                                placeholder="ofada"
                                readOnly={slugLocked}
                                aria-invalid={Boolean(errors.slug)}
                                className={
                                    slugLocked
                                        ? 'bg-muted text-muted-foreground'
                                        : undefined
                                }
                                {...slugRegistration}
                                onChange={(event) => {
                                    slugRegistration.onChange(event);
                                    syncDatabaseWithSlug(event.target.value);
                                }}
                            />
                            {fieldError(errors.slug?.message)}
                            <p className="text-[11px] text-muted-foreground">
                                {slugLocked
                                    ? `${eventCount} ${eventCount === 1 ? 'event is' : 'events are'} bound to this organizer, so its slug is fixed.`
                                    : 'Stable id used by the app. It also names the device database file.'}
                            </p>
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="api_base_url">
                            API base URL
                            <span className="text-destructive">*</span>
                        </Label>
                        <Input
                            id="api_base_url"
                            placeholder="https://ofada-rice-day-festival.accredit.vip/api/v1"
                            aria-invalid={Boolean(errors.api_base_url)}
                            {...register('api_base_url')}
                        />
                        {fieldError(errors.api_base_url?.message)}
                        <p className="text-[11px] text-muted-foreground">
                            Sent to the app as the organizer&apos;s API root,
                            overriding any value in the recipe.
                        </p>
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5">
                        <div>
                            <p className="text-[12.5px] font-medium">Active</p>
                            <p className="text-[11px] text-muted-foreground">
                                Inactive organizers cannot be bound to new
                                events.
                            </p>
                        </div>
                        <Switch
                            checked={isActive}
                            onCheckedChange={(checked) =>
                                setValue('is_active', checked)
                            }
                            aria-label="Organizer is active"
                        />
                    </div>
                </div>
            </section>

            <section className="overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-border">
                <div className="border-b border-border px-4 py-4 sm:px-5">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[14px] font-semibold">Recipe</h2>
                        <Badge variant={schemaBadge.variant}>
                            {schemaBadge.label}
                        </Badge>
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                        How the app talks to this API. Schema v1 and v2 are
                        accepted; v2 adds optional blocks for authentication,
                        path context, guest mapping, search modes, and cursor
                        pagination. The backend validates the full contract on
                        save, so invalid JSON or a missing key is rejected here.
                    </p>
                </div>
                <div className="space-y-4 p-4 sm:p-5">
                    <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 text-[10px] leading-relaxed text-muted-foreground">
                        <p className="text-[11.5px] text-muted-foreground">
                            {schemaNote}
                        </p>
                        <p className="mt-1 text-[11.5px] text-muted-foreground">
                            New organizers start from a schema v2 template.
                            Existing v1 recipes keep saving as v1 until you add{' '}
                            <code>&quot;schema_version&quot;: 2</code>.
                        </p>
                    </div>

                    <div className="rounded-lg border border-border/70 p-3 sm:p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                                <h3 className="text-[12.5px] font-semibold">
                                    API authentication
                                </h3>
                                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                                    Applied by the shared request engine to
                                    every roster, lookup, check-in, and status
                                    call. No call site adds headers by hand.
                                </p>
                            </div>
                            {!organizer?.auth_redacted ? (
                                <Badge variant="neutral">{authLabel}</Badge>
                            ) : null}
                        </div>

                        {organizer?.auth_redacted ? (
                            <div
                                role="note"
                                className="mt-3 flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-[12px] text-muted-foreground"
                            >
                                <Lock className="mt-0.5 size-3.5 shrink-0" />
                                <div>
                                    <p className="font-medium text-foreground">
                                        Credentials hidden for your role
                                    </p>
                                    <p className="mt-0.5">
                                        The backend redacted{' '}
                                        <code>api.auth</code> from this recipe
                                        because only full admins can view or
                                        change organizer credentials. Assigned
                                        ambassadors still receive the authorized
                                        auth from the per-event recipe
                                        endpoint.
                                    </p>
                                </div>
                            </div>
                        ) : !parsedRecipe ? (
                            <p className="mt-3 text-[11.5px] text-destructive">
                                Fix the recipe JSON before editing
                                authentication.
                            </p>
                        ) : (
                            <div className="mt-3 space-y-3">
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="organizer-auth-type">
                                            Auth type
                                        </Label>
                                        <Select
                                            value={authType}
                                            onValueChange={(value) => {
                                                if (
                                                    value &&
                                                    isAuthType(value)
                                                ) {
                                                    changeAuthType(value);
                                                }
                                            }}
                                        >
                                            <SelectTrigger
                                                id="organizer-auth-type"
                                                className="w-full"
                                                aria-label="API authentication type"
                                            >
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {AUTH_TYPE_OPTIONS.map(
                                                    (option) => (
                                                        <SelectItem
                                                            key={option.value}
                                                            value={option.value}
                                                        >
                                                            {option.label}
                                                        </SelectItem>
                                                    )
                                                )}
                                            </SelectContent>
                                        </Select>
                                    </div>

                                    {authType === 'bearer' ? (
                                        <div className="space-y-1.5">
                                            <Label htmlFor="organizer-auth-token">
                                                Bearer token
                                            </Label>
                                            <Input
                                                id="organizer-auth-token"
                                                type="password"
                                                autoComplete="new-password"
                                                value={authString(
                                                    auth,
                                                    'token'
                                                )}
                                                placeholder="token or {env:NAME}"
                                                onChange={(event) => {
                                                    const value =
                                                        event.target.value;
                                                    updateAuth((draft) => {
                                                        draft.token = value;
                                                    });
                                                }}
                                            />
                                        </div>
                                    ) : null}

                                    {authType === 'api_key' ? (
                                        <>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="organizer-auth-in">
                                                    Send key in
                                                </Label>
                                                <Select
                                                    value={
                                                        auth.in === 'query'
                                                            ? 'query'
                                                            : 'header'
                                                    }
                                                    onValueChange={(value) => {
                                                        if (
                                                            value ===
                                                                'header' ||
                                                            value === 'query'
                                                        ) {
                                                            updateAuth(
                                                                (draft) => {
                                                                    draft.in =
                                                                        value;
                                                                }
                                                            );
                                                        }
                                                    }}
                                                >
                                                    <SelectTrigger
                                                        id="organizer-auth-in"
                                                        className="w-full"
                                                        aria-label="Where to send the API key"
                                                    >
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="header">
                                                            Header
                                                        </SelectItem>
                                                        <SelectItem value="query">
                                                            Query parameter
                                                        </SelectItem>
                                                    </SelectContent>
                                                </Select>
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="organizer-auth-name">
                                                    Header or query name
                                                </Label>
                                                <Input
                                                    id="organizer-auth-name"
                                                    value={authString(
                                                        auth,
                                                        'name'
                                                    )}
                                                    placeholder="X-API-Key"
                                                    onChange={(event) => {
                                                        const value =
                                                            event.target.value;
                                                        updateAuth(
                                                            (draft) => {
                                                                draft.name =
                                                                    value;
                                                            }
                                                        );
                                                    }}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="organizer-auth-token">
                                                    API key
                                                </Label>
                                                <Input
                                                    id="organizer-auth-token"
                                                    type="password"
                                                    autoComplete="new-password"
                                                    value={authString(
                                                        auth,
                                                        'token'
                                                    )}
                                                    placeholder="key or {env:NAME}"
                                                    onChange={(event) => {
                                                        const value =
                                                            event.target.value;
                                                        updateAuth(
                                                            (draft) => {
                                                                draft.token =
                                                                    value;
                                                            }
                                                        );
                                                    }}
                                                />
                                            </div>
                                        </>
                                    ) : null}

                                    {authType === 'basic' ? (
                                        <>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="organizer-auth-username">
                                                    Username
                                                </Label>
                                                <Input
                                                    id="organizer-auth-username"
                                                    autoComplete="off"
                                                    value={authString(
                                                        auth,
                                                        'username'
                                                    )}
                                                    onChange={(event) => {
                                                        const value =
                                                            event.target.value;
                                                        updateAuth(
                                                            (draft) => {
                                                                draft.username =
                                                                    value;
                                                            }
                                                        );
                                                    }}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="organizer-auth-password">
                                                    Password
                                                </Label>
                                                <Input
                                                    id="organizer-auth-password"
                                                    type="password"
                                                    autoComplete="new-password"
                                                    value={authString(
                                                        auth,
                                                        'password'
                                                    )}
                                                    placeholder="password or {env:NAME}"
                                                    onChange={(event) => {
                                                        const value =
                                                            event.target.value;
                                                        updateAuth(
                                                            (draft) => {
                                                                draft.password =
                                                                    value;
                                                            }
                                                        );
                                                    }}
                                                />
                                            </div>
                                        </>
                                    ) : null}
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                    Prefer a per-event service credential over
                                    a human login. Never commit real secrets to
                                    source control:{' '}
                                    <code>{'{env:NAME}'}</code> tokens are
                                    resolved at request time, and on device
                                    only <code>EXPO_PUBLIC_*</code> values are
                                    inlined by Expo. The recipe stores{' '}
                                    <code>api.auth</code>; the backend redacts
                                    it for non-admin reads and delivers it to
                                    the app only through the per-event recipe
                                    endpoint for ambassadors assigned to that
                                    event.
                                </p>
                            </div>
                        )}
                    </div>

                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label htmlFor="recipe">Recipe JSON</Label>
                            <span className="text-[11px] text-muted-foreground">
                                The controls above edit this JSON; manual edits
                                stay in sync.
                            </span>
                        </div>
                        <Textarea
                            id="recipe"
                            rows={22}
                            spellCheck={false}
                            aria-invalid={Boolean(errors.recipe)}
                            className="min-h-[380px] font-mono text-[12px] leading-relaxed"
                            {...register('recipe')}
                        />
                        {fieldError(errors.recipe?.message)}
                        <p className="text-[11px] text-muted-foreground">
                            <code>organizer</code> and{' '}
                            <code>api.base_url</code> are filled in from the
                            fields above. On a new organizer{' '}
                            <code>database</code> is derived from the slug (
                            <code>guest_accreditation_&lt;slug&gt;.db</code>,
                            with dashes written as underscores), so no two
                            organizers share a local database file.
                        </p>
                    </div>
                </div>
            </section>

            {error ? (
                <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3.5 text-[12.5px] whitespace-pre-line text-destructive"
                >
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    {error}
                </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="outline" render={<Link href="/dashboard/organizers" />}>
                    Cancel
                </Button>
                <Button type="submit" disabled={loading}>
                    {loading ? <Loader2 className="size-4 animate-spin" /> : null}
                    {isEditing ? 'Save organizer' : 'Create organizer'}
                </Button>
            </div>
        </form>
    );
}
