import { FilterSearchResult } from '@atlassian-pi/jira-pi-common-models';
import { SiteSelector } from '@atlassianlabs/guipi-jira-components';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Grid } from '@mui/material';
import React, { useCallback, useEffect, useState } from 'react';
import { v4 } from 'uuid';

import { DetailedSiteInfo, emptySiteInfo } from '../../../../../atlclients/authInfo';
import { JQLEntry, savedFilterClause } from '../../../../../config/model';
import { FilterSearchResultsTable } from './FilterSearchResultsTable';

export type FilterSearchDialogProps = {
    open: boolean;
    sites: DetailedSiteInfo[];
    onCancel: () => void;
    onSave: (jqlEntries: JQLEntry[]) => void;
};

export const FilterSearchDialog: React.FunctionComponent<FilterSearchDialogProps> = ({
    open,
    sites,
    onCancel,
    onSave,
}) => {
    const [site, setSite] = useState(Array.isArray(sites) && sites.length > 0 ? sites[0] : emptySiteInfo);
    const [selectedFilters, setSelectedFilters] = useState<FilterSearchResult[]>([]);

    const handleSiteChange = useCallback((site: DetailedSiteInfo) => {
        setSelectedFilters([]);
        setSite(site);
    }, []);

    const handleSelectedFilters = useCallback((filters: FilterSearchResult[]) => {
        setSelectedFilters(filters);
    }, []);

    const handleSave = (linked: boolean) => {
        const entries: JQLEntry[] = selectedFilters.map((f) => {
            return {
                id: v4(),
                siteId: site.id,
                ...(linked && { filterId: f.id }),
                name: linked ? f.name : `${f.name} (local copy)`,
                query: linked ? savedFilterClause(f.id) : f.jql,
                enabled: true,
                monitor: true,
            };
        });

        onSave(entries);
    };

    useEffect(() => {
        setSelectedFilters([]);
        if (sites.length > 0) {
            setSite(sites[0]);
        }
    }, [open, sites]);

    return (
        <Dialog fullWidth maxWidth="md" open={open} onClose={onCancel}>
            <DialogTitle variant="h4">Filter Search</DialogTitle>
            <DialogContent>
                <DialogContentText>
                    Linked filters follow changes in Jira. A local copy is an editable snapshot.
                </DialogContentText>
                <Grid container direction="column" spacing={2}>
                    <Grid item>
                        <SiteSelector
                            name="site"
                            value={site.id}
                            label="Select a site"
                            required
                            sites={sites}
                            fullWidth
                            onSiteChange={handleSiteChange}
                        />
                    </Grid>
                    <Grid item>
                        <FilterSearchResultsTable key={site.id} site={site} onSelected={handleSelectedFilters} />
                    </Grid>
                </Grid>
            </DialogContent>
            <DialogActions>
                <Button
                    onClick={() => handleSave(true)}
                    variant="contained"
                    color="primary"
                    disabled={selectedFilters.length < 1}
                >
                    Link to Jira
                </Button>
                <Button onClick={() => handleSave(false)} disabled={!selectedFilters.length}>
                    Make a local copy
                </Button>
                <Button onClick={onCancel} color="primary">
                    Cancel
                </Button>
            </DialogActions>
            <Box marginBottom={3} />
        </Dialog>
    );
};
