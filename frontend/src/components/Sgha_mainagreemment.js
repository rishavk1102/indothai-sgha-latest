import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Form, Table } from 'react-bootstrap';
import { Button } from "primereact/button";
import { Sidebar } from 'primereact/sidebar';
import api from '../api/axios';
import AgreementBodyHtml from './AgreementBodyHtml';
import AgreementSectionPager from './AgreementSectionPager';
import ProposeCustomClause from './ProposeCustomClause';
import useAgreementSectionPager from '../hooks/useAgreementSectionPager';
import { CLAUSE_PARTS } from '../utils/customClauses';
import {
    buildFormDetailsAirportFields,
    getSelectedAirportOffice,
} from '../utils/clientWorkspace';
import { SECTION_DOC_KEYS } from '../utils/agreementSectionProgress';
import { selectHandlingCompany } from '../utils/sghaClauseParser';
import { useAuth } from '../context/AuthContext';

const Sgha_mainagreemment = ({
    templateYear = 2025,
    templateName = null,
    selectedCities = [],
    formData = {},
    airportId = null,
    onSectionCursorChange = null,
}) => {
    const { username } = useAuth();
    const firstAirportId = selectedCities[0]?.airport_id;
    const airportForm = (firstAirportId && formData[firstAirportId]) || {};
    const clientCompanyName =
        airportForm.company_name ||
        username ||
        '';
    const clientOffice = [airportForm.city, airportForm.country || airportForm.state]
        .filter(Boolean)
        .join(", ");
    const [handlingCompanyName, setHandlingCompanyName] = useState("");
    const [visibleRight, setVisibleRight] = useState(false);
    const [partiesOpen, setPartiesOpen] = useState(true);
    const [templateData, setTemplateData] = useState(null);
    const [loadingTemplate, setLoadingTemplate] = useState(false);
    const [mainAgreementSections, setMainAgreementSections] = useState([]);
    const airportOffice = getSelectedAirportOffice(selectedCities, formData) || getSelectedAirportOffice(selectedCities) || "";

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

    const articlePages = useMemo(
        () =>
            (mainAgreementSections || []).map((article) => ({
                key: String(article.articleNumber),
                label: `Article ${article.articleNumber}: ${article.articleTitle || ""}`.trim(),
                article,
            })),
        [mainAgreementSections],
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

     return (
        <>
            <div className="main-agreement comSty">
                <div className={`sgha-top-collapse border rounded bg-white mb-2 ${partiesOpen ? "is-open" : "is-closed"}`}>
                    <div className="sgha-top-collapse__bar d-flex justify-content-between align-items-center gap-2 px-3 py-2">
                        <button
                            type="button"
                            className="sgha-top-collapse__toggle btn btn-link text-decoration-none text-dark p-0 d-flex align-items-center gap-2"
                            onClick={() => setPartiesOpen((v) => !v)}
                            aria-expanded={partiesOpen}
                        >
                            <i className={`pi ${partiesOpen ? "pi-chevron-down" : "pi-chevron-right"}`} />
                            <span className="fw-semibold">Main Agreement — Parties</span>
                            {!partiesOpen && (
                                <span className="text-muted small text-truncate" style={{ maxWidth: 280 }}>
                                    {clientCompanyName || "Carrier"}
                                    {handlingCompanyName ? ` · ${handlingCompanyName}` : ""}
                                </span>
                            )}
                        </button>
                        <Button
                            icon="pi pi-pencil"
                            className="p-1 sigedit"
                            label="Edit"
                            tooltipOptions="left"
                            severity="danger"
                            text
                            onClick={() => setVisibleRight(true)}
                        />
                    </div>
                    {partiesOpen && (
                    <div className="sgha-top-collapse__body px-3 pb-3">
                    <Table className="table mb-0" borderless>
                        <tbody>
                            <tr>
                                <td className="d-flex gap-2 align-items-center">
                                    <span>An Agreement made between :</span>
                                    <b className="mb-0">{clientCompanyName || "Carrier"}</b>
                                    <i className="pi pi-lock text-muted" title="This name cannot be changed" style={{ fontSize: '12px' }} />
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
                    )}
                </div>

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
                        onSelect={(index) => {
                            pager.goTo(index);
                            setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 10);
                        }}
                        onPrev={() => {
                            pager.prev();
                            setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 10);
                        }}
                        onNext={() => {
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

            <Sidebar visible={visibleRight} position="right"  dismissable={false} onHide={() => setVisibleRight(false)} style={{width: '400px'}} className="Sghasisbar">
                <h5 className="py-4 border-bottom mb-4">Edit Main Agreemnet</h5>
                <Form.Group className="mb-3" controlId="formBasicEmail">
                    <Form.Label>An Agreement made between :</Form.Label>
                    <div className="position-relative">
                        <Form.Control
                            type="text"
                            value={clientCompanyName}
                            disabled
                            readOnly
                            placeholder="Carrier company name"
                            title="This name cannot be changed"
                            style={{ paddingRight: '2.25rem' }}
                        />
                        <i
                            className="pi pi-lock"
                            title="This name cannot be changed"
                            style={{
                                position: 'absolute',
                                right: '0.75rem',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                color: '#6c757d',
                                pointerEvents: 'none',
                            }}
                        />
                    </div>
                </Form.Group>
        
                <Form.Group className="mb-3" controlId="formBasicEmail">
                    <Form.Label>having its principal office at :</Form.Label>
                    <Form.Control type="text" value={clientOffice} disabled readOnly placeholder="Carrier office" />
                </Form.Group>
        
                <Form.Group className="mb-3" controlId="formHandlingCompany">
                    <Form.Label>hereinafter referred to as the 'Carrier' or the 'Handling Company' as the case may be, and:</Form.Label>
                    <Form.Control type="text" value={handlingCompanyName} disabled readOnly />
                </Form.Group>
        
                <Form.Group className="mb-3" controlId="formHandlingOffice">
                    <Form.Label>having its principal office at·</Form.Label>
                    <Form.Control type="text" value={airportOffice || "Selected airport"} disabled readOnly />
                </Form.Group>
                <div className="d-flex justify-content-end gap-2">
                    <Button
                    icon="pi pi-times"
                    label="Cancel"
                    className="py-2"
                    severity="secondary"
                    onClick={() => setVisibleRight(false)}
                    />
                    <Button
                    icon="pi pi-check"
                    label="Save"
                    className="py-2"
                    severity="success"
                />
                </div>
            </Sidebar>
        </>
    );
};

export default Sgha_mainagreemment;
