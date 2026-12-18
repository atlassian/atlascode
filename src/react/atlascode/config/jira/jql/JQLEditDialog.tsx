import { JQLErrors } from '@atlassian-pi/jira-pi-common-models';
import { JqlAutocompleteRestData, JQLInput, SiteSelector, Suggestion } from '@atlassianlabs/guipi-jira-components';
import {
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    Grid,
    TextField,
    Typography,
} from '@mui/material';
import React, { useCallback, useContext, useEffect, useState } from 'react';
import { useAsync } from 'react-async-hook';
import { Controller, useForm } from 'react-hook-form';
import { v4 } from 'uuid';

import { DetailedSiteInfo, emptySiteInfo } from '../../../../../atlclients/authInfo';
import { JQLEntry } from '../../../../../config/model';
import { ConfigControllerContext } from '../../configController';
import { useJqlValidator } from './useJqlValidator';

export type JQLEditDialogProps = {
    open: boolean;
    sites: DetailedSiteInfo[];
    jqlEntry?: JQLEntry;
    onCancel: () => void;
    onSave: (jqlEntry: JQLEntry) => void;
};

type FormFields = {
    name: string;
    site: string;
    jql: string;
};

const emptyJQLOptions: JqlAutocompleteRestData = {
    visibleFieldNames: [],
    visibleFunctionNames: [],
    jqlReservedWords: [],
};

export const JQLEditDialog: React.FunctionComponent<JQLEditDialogProps> = ({
    open,
    sites,
    jqlEntry,
    onCancel,
    onSave,
}) => {
    const controller = useContext(ConfigControllerContext);
    const [site, setSite] = useState(Array.isArray(sites) && sites.length > 0 ? sites[0] : emptySiteInfo);

    const jqlRestOptions = useAsync(async () => {
        return await controller.fetchJqlOptions(site);
    }, [site]);

    const {
        register,
        handleSubmit,
        formState: { errors, isValid },
        control,
        reset,
    } = useForm<FormFields>({
        mode: 'onChange',
    });

    const validateJql = useJqlValidator(site);

    register('jql', {
        validate: async (value?: string) => {
            if (value) {
                const jqlErrors: JQLErrors = await validateJql(value);
                return jqlErrors.errors.length > 0 ? jqlErrors.errors.join(',') : undefined;
            }
            return undefined;
        },
    });

    const jqlFetcher = useCallback(
        async (
            fieldName: string,
            userInput: string,
            predicateName?: string,
            abortSignal?: AbortSignal,
        ): Promise<Suggestion[]> => {
            return await controller.fetchJqlSuggestions(site, fieldName, userInput, predicateName, abortSignal);
        },
        [controller, site],
    );

    const handleSiteChange = useCallback((site: DetailedSiteInfo) => {
        setSite(site);
    }, []);

    const handleSave = useCallback(
        (data: FormFields) => {
            const entry: JQLEntry = jqlEntry
                ? jqlEntry
                : { id: v4(), siteId: '', name: '', query: '', enabled: true, monitor: true };

            const newEntry = Object.assign({}, entry, {
                siteId: data.site,
                name: data.name,
                // [VSCODE-1282] Having to revert to jqlEntry as there's a bug with how default values are handled currently
                query: data.jql || jqlEntry?.query,
            });

            onSave(newEntry);
        },
        [jqlEntry, onSave],
    );

    // The dialog stays mounted between edits, so the form must be reset to the entry being opened
    useEffect(() => {
        if (!open) {
            return;
        }

        const entrySite = sites.find((s) => s.id === jqlEntry?.siteId) ?? sites[0] ?? emptySiteInfo;
        setSite(entrySite);
        reset({
            name: jqlEntry?.name ?? '',
            site: entrySite.id,
            jql: jqlEntry?.query ?? '',
        });
    }, [open, jqlEntry, sites, reset]);

    return (
        <Dialog fullWidth maxWidth="md" open={open} onClose={onCancel}>
            <DialogTitle>
                <Typography variant="h4">JQL Editor</Typography>
            </DialogTitle>
            <DialogContent>
                <DialogContentText>{`Configure JQL Entry`}</DialogContentText>
                <Grid container direction="column" spacing={2}>
                    <Grid item>
                        <TextField
                            {...register('name', {
                                required: 'Name is required',
                            })}
                            required
                            id="name"
                            name="name"
                            label="Name"
                            defaultValue={jqlEntry ? jqlEntry.name : ''}
                            helperText={errors.name ? errors.name.message : undefined}
                            fullWidth
                            error={!!errors.name}
                        />
                    </Grid>
                    <Grid item>
                        <Controller
                            control={control}
                            name="site"
                            defaultValue={site.id}
                            render={({ field }) => (
                                <SiteSelector
                                    {...field}
                                    label="Select a site"
                                    required
                                    error={!!errors.site}
                                    sites={sites}
                                    helperText={errors.site ? errors.site.message : ''}
                                    fullWidth
                                    onSiteChange={handleSiteChange}
                                />
                            )}
                        />
                    </Grid>
                    <Grid item>
                        <div>
                            <Controller
                                control={control}
                                name="jql"
                                render={({ field }) => (
                                    <JQLInput
                                        {...field}
                                        defaultValue={jqlEntry ? jqlEntry.query : ''}
                                        loading={jqlRestOptions.loading}
                                        disabled={jqlRestOptions.loading}
                                        required
                                        id="jql"
                                        name="jql"
                                        label="Enter JQL"
                                        fullWidth
                                        jqlAutocompleteRestData={
                                            jqlRestOptions.result ? jqlRestOptions.result : emptyJQLOptions
                                        }
                                        suggestionFetcher={jqlFetcher}
                                        helperText={errors.jql ? errors.jql.message : undefined}
                                        error={!!errors.jql}
                                    />
                                )}
                            />
                        </div>
                    </Grid>
                </Grid>
            </DialogContent>
            <DialogActions>
                <Button disabled={!isValid} onClick={handleSubmit(handleSave)} variant="contained" color="primary">
                    Save JQL
                </Button>
                <Button onClick={onCancel} color="primary">
                    Cancel
                </Button>
            </DialogActions>
            <Box marginBottom={3} />
        </Dialog>
    );
};
