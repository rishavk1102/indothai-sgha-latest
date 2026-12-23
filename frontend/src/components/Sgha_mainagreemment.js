import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Form, Table } from 'react-bootstrap';
import { Button } from "primereact/button";
import { Sidebar } from 'primereact/sidebar';
import { Dialog } from 'primereact/dialog';
import api from '../api/axios';
import AgreementBodyHtml from './AgreementBodyHtml';
import AgreementSectionPager from './AgreementSectionPager';
import ProposeCustomClause from './ProposeCustomClause';
import { CustomClauseNavBadge, useSectionCustomClauses } from './SghaChangeBadge';
import useAgreementSectionPager from '../hooks/useAgreementSectionPager';
import { CLAUSE_PARTS } from '../utils/customClauses';
import {
    buildFormDetailsAirportFields,
    getSelectedAirportOffice,
} from '../utils/clientWorkspace';
import { SECTION_DOC_KEYS } from '../utils/agreementSectionProgress';
import { selectHandlingCompany } from '../utils/sghaClauseParser';
import { useAuth } from '../context/AuthContext';
import { buildPartyOverrides, readPartyOverrides } from '../utils/sghaParties';

const NAME_KEYS = ['carrier_name', 'handling_name'];

const Sgha_mainagreemment = ({
    templateYear = 2025,
    templateName = null,
    selectedCities = [],
    formData = {},
    airportId = null,
    onSectionCursorChange = null,
    /** Admin round trip only: lets IndoThai edit the parties for this one SGHA. */
    canEditParties = false,
    /** (overrides | null) => void — saves the overrides onto this airport's form data. */
    onPartiesChange = null,
    /** Next document after Main Agreement (e.g. "Annex A" or "Annex B"). */
    nextDocLabel = null,
    onNextDoc = null,
    /** Optional change summary shown in the pager footer. */
    footerNote = null,
}) => {
    const { username } = useAuth();
    const firstAirportId = selectedCities[0]?.airport_id;
    const airportForm = (firstAirportId && formData[firstAirportId]) || {};
    const defaultCarrierName =
        airportForm.company_name ||
        username ||
        '';
    const defaultCarrierOffice = [airportForm.city, airportForm.country || airportForm.state]
        .filter(Boolean)
        .join(", ");
    const [defaultHandlingName, setHandlingCompanyName] = useState("");
    const [visibleRight, setVisibleRight] = useState(false);
    const [templateData, setTemplateData] = useState(null);
    const [loadingTemplate, setLoadingTemplate] = useState(false);
    const [mainAgreementSections, setMainAgreementSections] = useState([]);
    const defaultHandlingOffice = getSelectedAirportOffice(selectedCities, formData) || getSelectedAirportOffice(selectedCities) || "";

    // Defaults come from the client / handling company records; overrides are this SGHA only.
    const partyDefaults = {
        carrier_name: defaultCarrierName,
        carrier_office: defaultCarrierOffice,
        handling_name: defaultHandlingName,
        handling_office: defaultHandlingOffice,
    };
    const overrides = readPartyOverrides(airportForm);
    const parties = { ...partyDefaults, ...overrides };
    const clientCompanyName = parties.carrier_name;
    const clientOffice = parties.carrier_office;
    const handlingCompanyName = parties.handling_name;
    const airportOffice = parties.handling_office;
    const hasOverrides = Object.keys(overrides).length > 0;

    const [draft, setDraft] = useState(parties);
    const [unlockedNames, setUnlockedNames] = useState({});
    const [unlockTarget, setUnlockTarget] = useState(null);
    const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);

    const openEditor = () => {
        setDraft(parties);
        // A name that was already overridden stays editable; otherwise it starts locked.
        setUnlockedNames(
            NAME_KEYS.reduce((acc, key) => ({ ...acc, [key]: !!overrides[key] }), {}),
        );
        setVisibleRight(true);
    };

    const closeEditor = () => {
        setVisibleRight(false);
        setConfirmSaveOpen(false);
        setUnlockTarget(null);
    };

    const pendingOverrides = buildPartyOverrides(draft, partyDefaults);
    const isDirty =
        JSON.stringify(pendingOverrides || {}) !== JSON.stringify(overrides);

    const commitSave = () => {
        if (onPartiesChange) onPartiesChange(pendingOverrides);
        closeEditor();
    };

    const resetToDefaults = () => {
        setDraft(partyDefaults);
        setUnlockedNames({});
    };

    const setField = (key) => (e) => {
        const value = e.target.value;
        setDraft((prev) => ({ ...prev, [key]: value }));
    };

    useEffect(() => {
        let cancelled = false;
        const loadHandlingCompany = async () => {
            try {
                const airportFields = buildFormDetailsAirportFields(selectedCities, formData);
                if (!airportFields.airport_id && !airportFields.airport_city) {
                    if (!cancelled) setHandlingCompanyName("");
                    return;
                }
                const businessResponse = await api.get("/business/fetch_businesses_test", {
                    params: { limit: 100 },
                });
                const matched = selectHandlingCompany(
                    businessResponse.data?.data || [],
                    { form_details: airportFields },
                );
                if (!cancelled) {
                    setHandlingCompanyName(matched?.name || "");
                }
            } catch (error) {
                console.error("Error fetching handling company:", error);
                if (!cancelled) setHandlingCompanyName("");
            }
        };
        loadHandlingCompany();
        return () => {
            cancelled = true;
        };
    }, [selectedCities, formData]);

    // Parse Main Agreement template data to extract sections
    const parseMainAgreementData = useCallback((templateData) => {
        if (!templateData || !Array.isArray(templateData)) {
            console.log('Main Agreement: No template data or not an array');
            setMainAgreementSections([]);
            return;
        }

        console.log('Main Agreement: Parsing template data', templateData);

        const sections = [];
        let currentArticle = null;
        let currentSection = null;
        let currentMainSection = null;
        let mainSectionHeading = null;

        templateData.forEach((field, index) => {
            // Check if we're entering a main section (Article 1, Article 2, etc.)
            if (field.type === 'heading_no') {
                const sectionNum = String(field.value);
                
                // Main article number (1, 2, … 12, …) — accept 'heading' or 'subheading'
                if (!sectionNum.includes('.') && /^\d+$/.test(sectionNum)) {
                    const nextField = templateData[index + 1];
                    if (index + 1 < templateData.length && nextField && (nextField.type === 'heading' || nextField.type === 'subheading')) {
                        currentMainSection = sectionNum;
                        mainSectionHeading = nextField.value ?? '';
                        // Important: clear subsection cursor so Article 2+ editors
                        // do not keep attaching to the last subsection of Article 1
                        currentSection = null;
                        
                        // Create new article section
                        currentArticle = {
                            articleNumber: sectionNum,
                            articleTitle: mainSectionHeading,
                            sections: []
                        };
                        sections.push(currentArticle);
                        console.log('Main Agreement: Created article', currentArticle);
                        return;
                    }
                }

                // Handle subsection numbers (like 1.1, 1.2, etc.)
                if (sectionNum.includes('.') && currentMainSection) {
                    const nextField = index + 1 < templateData.length ? templateData[index + 1] : null;
                    if (nextField && nextField.type === 'subheading') {
                        currentSection = {
                            sectionNumber: sectionNum,
                            sectionTitle: nextField.value || '',
                            content: null
                        };
                        if (currentArticle) {
                            currentArticle.sections.push(currentSection);
                        }
                        return;
                    }
                }
            }

            // Check for subheading_no fields
            if (field.type === 'subheading_no' && currentMainSection) {
                const headingNo = String(field.value);
                if (headingNo.includes('.')) {
                    const nextField = index + 1 < templateData.length ? templateData[index + 1] : null;
                    const subheadingText = (nextField && nextField.type === 'subheading') ? nextField.value : '';
                    
                    currentSection = {
                        sectionNumber: headingNo,
                        sectionTitle: subheadingText,
                        content: null
                    };
                    if (currentArticle) {
                        currentArticle.sections.push(currentSection);
                    }
                    return;
                }
            }

            // Find editor content - can be for a section or directly for an article
            if (field.type === 'editor' && currentArticle) {
                if (currentSection) {
                    // Editor content belongs to a subsection
                    currentSection.content = field.value;
                    console.log('Main Agreement: Added content to section', currentSection);
                } else {
                    // Editor content is directly for the article (no subsections)
                    // Create a default section to hold the content
                    const defaultSection = {
                        sectionNumber: null,
                        sectionTitle: null,
                        content: field.value
                    };
                    currentArticle.sections.push(defaultSection);
                    console.log('Main Agreement: Added default section with content to article', currentArticle);
                }
            }
        });

        console.log('Main Agreement: Final parsed sections', sections);
        setMainAgreementSections(sections);
    }, []);

    // Fetch Main Agreement template data
    useEffect(() => {
        const fetchMainAgreementData = async () => {
            try {
                setLoadingTemplate(true);
                const url = `/sgha_template_content/get/${templateYear}/Main Agreement/Section Template`;
                const params = (templateName != null && String(templateName).trim() !== '')
                  ? { template_name: String(templateName).trim() }
                  : {};
                console.log('[Main Agreement] fetch:', url, 'params:', params);
                const response = await api.get(url, { params });
                console.log('[Main Agreement] response:', response.status, '| has content:', !!response.data?.data?.content);

                if (response.data?.data?.content) {
                    const content = response.data.data.content;
                    let parsedContent;
                    try {
                        parsedContent = typeof content === 'string' 
                            ? JSON.parse(content) 
                            : content;
                    } catch (parseError) {
                        console.error('Error parsing Main Agreement content:', parseError);
                        setTemplateData(null);
                        return;
                    }
                    
                    setTemplateData(parsedContent);
                    parseMainAgreementData(parsedContent);
                }
            } catch (error) {
                console.error("Error fetching Main Agreement template data:", error);
                setTemplateData(null);
            } finally {
                setLoadingTemplate(false);
            }
        };

        fetchMainAgreementData();
    }, [parseMainAgreementData, templateYear, templateName]);

    const renderHTMLContent = (htmlString) => {
        if (!htmlString) return null;
        return <AgreementBodyHtml content={htmlString} />;
    };

    const resolvedAirportId =
        airportId ?? selectedCities[0]?.airport_id ?? null;

    const customClauseCounts = useSectionCustomClauses(resolvedAirportId, CLAUSE_PARTS.main);

    const articlePages = useMemo(
        () =>
            (mainAgreementSections || []).map((article) => {
                const key = String(article.articleNumber);
                const c = customClauseCounts.get(key);
                return {
                    key,
                    label: `Article ${article.articleNumber}: ${article.articleTitle || ""}`.trim(),
                    article,
                    badge: c ? <CustomClauseNavBadge active={c.active} removed={c.removed} /> : null,
                };
            }),
        [mainAgreementSections, customClauseCounts],
    );

    const pager = useAgreementSectionPager({
        airportId: resolvedAirportId,
        docKey: SECTION_DOC_KEYS.main,
        pages: articlePages,
        onCursorChange: onSectionCursorChange,
    });

    const currentArticle =
        pager.currentPage?.article ||
        mainAgreementSections[pager.pageIndex] ||
        null;

    const partiesIntro = {
        label: "Parties",
        content: (
            <div className="border rounded bg-white p-3">
                <div className="d-flex justify-content-between align-items-center mb-2">
                    <h5 className="mb-0">Main Agreement — Parties</h5>
                    {canEditParties && (
                        <Button
                            icon="pi pi-pencil"
                            className="p-1"
                            label="Edit"
                            size="small"
                            outlined
                            onClick={openEditor}
                        />
                    )}
                </div>
                {hasOverrides && (
                    <div className="small text-muted mb-2">
                        <i className="pi pi-info-circle me-1" />
                        Parties edited for this SGHA only.
                    </div>
                )}
                <Table className="table mb-0" borderless>
                    <tbody>
                        <tr>
                            <td className="d-flex gap-2 align-items-center">
                                <span>An Agreement made between :</span>
                                <b className="mb-0">{clientCompanyName || "Carrier"}</b>
                                {!overrides.carrier_name && (
                                    <i className="pi pi-lock text-muted" title="Locked: comes from the client record" style={{ fontSize: '12px' }} />
                                )}
                            </td>
                        </tr>
                        <tr>
                            <td className="d-flex gap-2">
                                <span>having its principal office at·</span>
                                <b className="mb-0">{clientOffice || "—"}</b>
                            </td>
                        </tr>
                        <tr>
                            <td>hereinafter referred to as the 'Carrier' or the 'Handling Company' as the case may be,</td>
                        </tr>
                        <tr>
                            <td className="d-flex gap-2 align-items-center">
                                <span>and:</span>
                                <b className="mb-0">{handlingCompanyName}</b>
                            </td>
                        </tr>
                        <tr>
                            <td className="d-flex gap-2">
                                <span>having its principal office at·</span>
                                <b className="mb-0">{airportOffice || "Selected airport"}</b>
                            </td>
                        </tr>
                        <tr>
                            <td>hereinafter referred to as the 'Handling Company' or the 'Carrier', as the case may be, the Carrier and/or the Handling Company may hereinafter be referred to as the "Party(ies)" Whereby all the parties agree as follows:</td>
                        </tr>
                    </tbody>
                </Table>
            </div>
        ),
    };

    const hasNextDoc = Boolean(nextDocLabel && typeof onNextDoc === "function");
    const onLastArticle =
        articlePages.length > 0 && pager.pageIndex >= articlePages.length - 1;
    const nextLabel =
        hasNextDoc && onLastArticle ? `Continue to ${nextDocLabel}` : undefined;
    const nextShortcutLabel =
        hasNextDoc && !onLastArticle && articlePages.length > 0 && pager.hasVisitedAll
            ? `Go to ${nextDocLabel}`
            : null;

    return (
        <>
            <div className="main-agreement comSty">
                {loadingTemplate ? (
                    <div className="text-center p-4 border rounded bg-white">
                        <i className="pi pi-spin pi-spinner me-2"></i>
                        Loading Main Agreement content...
                    </div>
                ) : articlePages.length > 0 ? (
                    <AgreementSectionPager
                        pages={articlePages}
                        pageIndex={pager.pageIndex}
                        maxUnlockedIndex={pager.maxUnlocked}
                        layout="sidebar"
                        docLabel="Main Agreement"
                        intro={partiesIntro}
                        nextLabel={nextLabel}
                        nextShortcutLabel={nextShortcutLabel}
                        onNextShortcut={hasNextDoc ? onNextDoc : null}
                        footerNote={footerNote}
                        onSelect={(index) => {
                            pager.goTo(index);
                            setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 10);
                        }}
                        onPrev={() => {
                            pager.prev();
                            setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 10);
                        }}
                        onNext={() => {
                            if (hasNextDoc && onLastArticle) {
                                if (typeof onNextDoc === "function") onNextDoc();
                                return;
                            }
                            pager.next();
                            setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 10);
                        }}
                    >
                        {currentArticle ? (
                            <div className="border rounded bg-white p-3">
                                <h5 className="mb-3">
                                    Article {currentArticle.articleNumber}: {currentArticle.articleTitle}
                                </h5>
                                {(currentArticle.sections || []).map((section, sectionIndex) => (
                                    <div
                                        key={`section-${sectionIndex}`}
                                        className={sectionIndex < currentArticle.sections.length - 1 ? "mb-3" : undefined}
                                    >
                                        {section.sectionNumber && section.sectionTitle && (
                                            <h6>{section.sectionNumber} {section.sectionTitle}</h6>
                                        )}
                                        {section.content && renderHTMLContent(section.content)}
                                    </div>
                                ))}
                                {(currentArticle.sections || []).length === 0 && (
                                    <p className="text-muted mb-0">No content available for this article.</p>
                                )}
                                <ProposeCustomClause
                                    airportId={resolvedAirportId}
                                    part={CLAUSE_PARTS.main}
                                    anchorSectionKey={String(currentArticle.articleNumber)}
                                    onChange={onSectionCursorChange}
                                />
                            </div>
                        ) : null}
                    </AgreementSectionPager>
                ) : (
                    <div className="p-3 border rounded bg-white text-muted">
                        No Main Agreement articles available for this template.
                    </div>
                )}
            </div>

            <Sidebar visible={visibleRight && canEditParties} position="right" dismissable={false} onHide={closeEditor} style={{width: '400px'}} className="Sghasisbar">
                <h5 className="py-4 border-bottom mb-3">Edit Main Agreement parties</h5>
                <div className="alert alert-warning py-2 small mb-4">
                    <i className="pi pi-exclamation-triangle me-1" />
                    Changes here apply to <strong>this SGHA only</strong>. The client profile,
                    the handling company record and other agreements are not changed.
                </div>

                {[
                    { key: 'carrier_name', label: "An Agreement made between :", placeholder: "Carrier company name", who: "carrier" },
                    { key: 'carrier_office', label: "having its principal office at :", placeholder: "City, Country" },
                    { key: 'handling_name', label: "hereinafter referred to as the 'Carrier' or the 'Handling Company' as the case may be, and:", placeholder: "Handling company name", who: "handling company" },
                    { key: 'handling_office', label: "having its principal office at :", placeholder: "City, Country" },
                ].map(({ key, label, placeholder, who }) => {
                    const isName = NAME_KEYS.includes(key);
                    const locked = isName && !unlockedNames[key];
                    const edited = String(draft[key] || '').trim() !== String(partyDefaults[key] || '').trim();
                    return (
                        <Form.Group className="mb-3" controlId={`party-${key}`} key={key}>
                            <Form.Label className="d-flex justify-content-between align-items-start gap-2 w-100">
                                <span>{label}</span>
                                {edited && <span className="badge text-bg-warning">Edited</span>}
                            </Form.Label>
                            <div className="d-flex gap-2 align-items-center">
                                <Form.Control
                                    type="text"
                                    value={draft[key] || ''}
                                    onChange={setField(key)}
                                    disabled={locked}
                                    readOnly={locked}
                                    placeholder={placeholder}
                                    title={locked ? `Locked: the ${who} name. Unlock to change it for this SGHA.` : undefined}
                                />
                                {isName && locked && (
                                    <Button
                                        type="button"
                                        icon="pi pi-lock"
                                        outlined
                                        severity="secondary"
                                        className="py-2"
                                        title={`Unlock the ${who} name`}
                                        aria-label={`Unlock the ${who} name`}
                                        onClick={() => setUnlockTarget({ key, who })}
                                    />
                                )}
                            </div>
                            {edited && partyDefaults[key] && (
                                <Form.Text className="text-muted">
                                    Default: {partyDefaults[key]}
                                </Form.Text>
                            )}
                        </Form.Group>
                    );
                })}

                <div className="d-flex justify-content-between gap-2 flex-wrap">
                    <Button
                        type="button"
                        icon="pi pi-replay"
                        label="Reset to defaults"
                        className="py-2"
                        text
                        severity="secondary"
                        onClick={resetToDefaults}
                    />
                    <div className="d-flex gap-2">
                        <Button
                            icon="pi pi-times"
                            label="Cancel"
                            className="py-2"
                            severity="secondary"
                            onClick={closeEditor}
                        />
                        <Button
                            icon="pi pi-check"
                            label="Save"
                            className="py-2"
                            severity="success"
                            disabled={!isDirty}
                            onClick={() => setConfirmSaveOpen(true)}
                        />
                    </div>
                </div>
            </Sidebar>

            <Dialog
                header="Unlock this name?"
                visible={!!unlockTarget}
                style={{ width: '440px' }}
                className="sgha-agreement-dialog"
                onHide={() => setUnlockTarget(null)}
                footer={
                    <div className="d-flex justify-content-end gap-2">
                        <Button label="Keep locked" outlined severity="secondary" onClick={() => setUnlockTarget(null)} />
                        <Button
                            label="Unlock name"
                            icon="pi pi-lock-open"
                            severity="danger"
                            onClick={() => {
                                setUnlockedNames((prev) => ({ ...prev, [unlockTarget.key]: true }));
                                setUnlockTarget(null);
                            }}
                        />
                    </div>
                }
            >
                <p className="mb-2">
                    <i className="pi pi-exclamation-triangle text-danger me-2" />
                    <strong>Changing this is not recommended.</strong>
                </p>
                <p className="mb-0">
                    This is the legal name of the {unlockTarget?.who} that appears on the agreement.
                    Changing it changes the party name on this SGHA and its PDF. Only do this if the
                    name on record is wrong for this agreement. Other SGHAs and the {unlockTarget?.who} record
                    are not changed.
                </p>
            </Dialog>

            <Dialog
                header="Save for this SGHA only?"
                visible={confirmSaveOpen}
                style={{ width: '440px' }}
                className="sgha-agreement-dialog"
                onHide={() => setConfirmSaveOpen(false)}
                footer={
                    <div className="d-flex justify-content-end gap-2">
                        <Button label="Go back" outlined severity="secondary" onClick={() => setConfirmSaveOpen(false)} />
                        <Button label="Save for this SGHA" icon="pi pi-check" severity="success" onClick={commitSave} />
                    </div>
                }
            >
                <p className="mb-0">
                    These parties will be used on this SGHA ({selectedCities[0]?.name || selectedCities[0]?.city || 'this airport'}) and
                    its PDF only. The client profile, handling company record and other SGHAs stay as they are.
                </p>
            </Dialog>
        </>
    );
};

export default Sgha_mainagreemment;
