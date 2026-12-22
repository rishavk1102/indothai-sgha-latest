import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from '../../context/AuthContext';
import { Row, Col, Card, Form, Badge, Table } from "react-bootstrap";
import { Button } from "primereact/button";
import { Avatar } from 'primereact/avatar';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { Calendar } from 'primereact/calendar';
import { InputIcon } from "primereact/inputicon";
import { IconField } from "primereact/iconfield";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Checkbox } from "primereact/checkbox";
import { TabView, TabPanel } from 'primereact/tabview';
import { FaHeading } from 'react-icons/fa';
import { AiOutlineEdit, AiOutlineForm } from 'react-icons/ai';
import { BiText } from 'react-icons/bi';
import { LuTable } from 'react-icons/lu';
import { MdCheckBox, MdFlight, MdFormatListNumbered, MdOutlineSubdirectoryArrowRight, MdSubtitles } from 'react-icons/md';
import DOMPurify from 'dompurify';
import api from '../../api/axios';
import {
  fetchCatalogAirports,
  formatAirportFilterLabel,
} from '../../api/clientCatalog';
import GifLoder from '../../interfaces/GifLoder';
import { generateSubmissionPDF } from '../../utils/generateSubmissionPDF';
import { formatFormDetailsAircraft } from '../../utils/clientWorkspace';
import { getSocket } from '../../context/socket';
import SubmissionCommentThread from '../../components/SubmissionCommentThread';
import CustomEditor from '../../components/CustomEditor';
import { EmployeePageHeader } from '../../components/EmployeePageChrome';
import { useAppMessageDialog } from '../../hooks/useAppMessageDialog';

const AgreedServicesCharges = () => {
   const { role, userId, username } = useAuth();
   const { showError, showWarn, messageDialog } = useAppMessageDialog();
   const location = useLocation();
   const navigate = useNavigate();

   const [expandedRow, setExpandedRow] = useState(null);
   const [visible, setVisible] = useState(false);
   const [searchValue, setSearchValue] = useState('');
   const [submissions, setSubmissions] = useState([]);
   const [filteredSubmissions, setFilteredSubmissions] = useState([]);
   const [loading, setLoading] = useState(true);
   const [statusCounts, setStatusCounts] = useState({
      Pending: 0,
      'In Progress': 0,
      Completed: 0,
      Suspended: 0,
      Cancelled: 0,
      Expired: 0,
   });
   const [activeStatus, setActiveStatus] = useState('Pending');
   const [sortOrder, setSortOrder] = useState('DESC');
   const [perPage, setPerPage] = useState(15);
   const [airports, setAirports] = useState([]);
   const [selectedAirport, setSelectedAirport] = useState('');
   const [selectedSubmission, setSelectedSubmission] = useState(null);
   const [selectedStatus, setSelectedStatus] = useState(null);
   const [effectiveStartDate, setEffectiveStartDate] = useState(null);
   const [effectiveEndDate, setEffectiveEndDate] = useState(null);
   const [loadingTemplate, setLoadingTemplate] = useState(false);
   const [itemTextMap, setItemTextMap] = useState({}); // Map of item numbers to their text
   const [sectionTitles, setSectionTitles] = useState({}); // Map of section keys to their titles
   const [dialogVariables, setDialogVariables] = useState({}); // Variables for the dialog
   const [dialogTemplateVariables, setDialogTemplateVariables] = useState([]); // Template variable names for dialog
   const [loadingDialogVariables, setLoadingDialogVariables] = useState(false); // Loading state for dialog variables
   const [submissionVariables, setSubmissionVariables] = useState({}); // Map of submission_id to variables
   const [templateVariables, setTemplateVariables] = useState({}); // Map of submission_id to template variable names
   const [loadingVariables, setLoadingVariables] = useState({}); // Map of submission_id to loading state
   const [dialogCustomClauses, setDialogCustomClauses] = useState([]);
   const [clauseDrafts, setClauseDrafts] = useState({}); // clause_id -> { final_number, admin_body, decline_reason }
   const [pendingClauseSubmissionIds, setPendingClauseSubmissionIds] = useState([]);
   const [filterPendingClauses, setFilterPendingClauses] = useState(false);
   const isClosingRef = useRef(false); // Ref to track if we're intentionally closing

   const [commentVisible, setCommentVisible] = useState(false);
   const [commentSubmission, setCommentSubmission] = useState(null);
   const [highlightCommentId, setHighlightCommentId] = useState(null);

   // Edit agreement state (template-based like createSGHATemplate)
   const [editDialogVisible, setEditDialogVisible] = useState(false);
   const [editSubmission, setEditSubmission] = useState(null);
   const [editFields, setEditFields] = useState([]);
   const [editActiveDoc, setEditActiveDoc] = useState('Main Agreement'); // Main Agreement | Annex A | Annex B
   const [editFieldsByDoc, setEditFieldsByDoc] = useState({
      'Main Agreement': [],
      'Annex A': [],
      'Annex B': [],
   });
   const [editTemplateData, setEditTemplateData] = useState(null);
   const [editNote, setEditNote] = useState('');
   const [editLoading, setEditLoading] = useState(false);
   const [editSaving, setEditSaving] = useState(false);

   // Snapshot of editFields when dialog opened (for correct edit history when submission had no _templateFields)
   const initialEditFieldsRef = useRef(null);
   const submissionHadTemplateFieldsRef = useRef(false);

   // History state (employee can see what was changed)
   const [historyDialogVisible, setHistoryDialogVisible] = useState(false);
   const [historySubmission, setHistorySubmission] = useState(null);
   const [editHistory, setEditHistory] = useState([]);
   const [historyLoading, setHistoryLoading] = useState(false);

   const senderType = role === 'Client' ? 'Client' : 'Employee';
   
   const toggleRow = (id) => {
      setExpandedRow(expandedRow === id ? null : id);
   };

   const openCommentDialog = (submission, commentId = null) => {
      setCommentSubmission(submission);
      setHighlightCommentId(commentId ? String(commentId) : null);
      setCommentVisible(true);
   };

   useEffect(() => {
      const params = new URLSearchParams(location.search);
      const submissionId = params.get('submission');
      if (!submissionId) return;
      const commentId = params.get('comment');
      const match = submissions.find(
         (item) => String(item.submission_id) === String(submissionId),
      );
      setCommentSubmission(
         match || {
            submission_id: Number(submissionId),
            client_name: `Submission #${submissionId}`,
         },
      );
      setHighlightCommentId(commentId);
      setCommentVisible(true);
      navigate(location.pathname, { replace: true });
   }, [location.pathname, location.search, navigate, submissions]);

   // Format comment time
   const formatCommentTime = (dateStr) => {
      if (!dateStr) return '';
      const date = new Date(dateStr);
      const now = new Date();
      const diffMs = now - date;
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 1) return 'Just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      if (diffDays < 7) return `${diffDays}d ago`;
      return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
   };

   // Function to close dialog and reset state
   const closeDialog = useCallback(() => {
      if (isClosingRef.current) return; // Prevent double close
      isClosingRef.current = true;
      
      setVisible(false);
      setSelectedSubmission(null);
      setSelectedStatus(null);
      setEffectiveStartDate(null);
      setEffectiveEndDate(null);
      setDialogVariables({});
      setDialogTemplateVariables([]);
      setLoadingDialogVariables(false);
      
      // Reset the ref after a short delay
      setTimeout(() => {
         isClosingRef.current = false;
      }, 100);
   }, []);

   // Parse HTML content to extract items with their text and numbers
   const parseHTMLContent = useCallback((htmlString) => {
      console.log('=== PARSE HTML: Starting parseHTMLContent ===', {
         htmlLength: htmlString?.length,
         htmlType: typeof htmlString,
         htmlPreview: htmlString?.substring(0, 200),
      });
            
      if (!htmlString) {
         console.warn('=== PARSE HTML: No HTML string provided ===');
         return { items: {} };
      }
      
      try {
         const tempDiv = document.createElement('div');
         tempDiv.innerHTML = DOMPurify.sanitize(htmlString, { ALLOWED_TAGS: ['ol', 'ul', 'li'] });
         
         console.log('=== PARSE HTML: After sanitization ===', {
            innerHTML: tempDiv.innerHTML.substring(0, 500),
         });
         
         const allLists = Array.from(tempDiv.querySelectorAll('ol, ul'));
         console.log('=== PARSE HTML: All lists found ===', {
            totalLists: allLists.length,
            listTags: allLists.map(list => list.tagName),
         });
         
         const topLevelLists = allLists.filter(list => {
            let parent = list.parentElement;
            while (parent && parent !== tempDiv) {
               if (parent.tagName === 'OL' || parent.tagName === 'UL') {
                  return false;
                     }
               parent = parent.parentElement;
            }
            return true;
         });
         
         console.log('=== PARSE HTML: Top level lists ===', {
            count: topLevelLists.length,
            listTags: topLevelLists.map(list => list.tagName),
         });
         
         let globalItemCounter = 1;
         let topLevelIndex = 0;
         const itemsMap = {};
         
         const convertListItems = (listElement, parentIndexPath = [], isTopLevelList = false) => {
            if (!listElement || (listElement.tagName !== 'OL' && listElement.tagName !== 'UL')) {
               return [];
            }
            
            const items = [];
            const allChildren = Array.from(listElement.children);
            let currentItemIndex = 0;
            
            console.log(`=== PARSE HTML: Processing list element ===`, {
               tagName: listElement.tagName,
               childrenCount: allChildren.length,
               parentIndexPath,
               isTopLevelList,
            });
            
            for (let i = 0; i < allChildren.length; i++) {
               const child = allChildren[i];
               
               if (child.tagName === 'LI') {
                  const item = child;
                  const itemIndex = currentItemIndex;
                  currentItemIndex++;
                  
                  const itemClone = item.cloneNode(true);
                  const nestedListsInClone = itemClone.querySelectorAll('ol, ul');
                  nestedListsInClone.forEach(nestedList => nestedList.remove());
                  
                  const textContent = itemClone.textContent || itemClone.innerText || '';
                  const cleanText = textContent.trim();
                  
                  let currentIndexPath;
                  if (isTopLevelList && parentIndexPath.length === 0) {
                     topLevelIndex++;
                     currentIndexPath = [topLevelIndex];
                  } else {
                     currentIndexPath = [...parentIndexPath, itemIndex + 1];
                  }
                  const hierarchicalIndex = currentIndexPath.join('.');
                  
                  const itemId = `item-${globalItemCounter}`;
                  globalItemCounter++;
                  
                  let subItems = null;
                  const nestedLists = item.querySelectorAll('ol, ul');
                  if (nestedLists.length > 0) {
                     subItems = [];
                     nestedLists.forEach(nestedList => {
                        const nestedItems = convertListItems(nestedList, currentIndexPath, false);
                        nestedItems.forEach(nestedItem => {
                           subItems.push(nestedItem);
                        });
                     });
                  }
                  
                  const itemData = {
                     id: itemId,
                     index: hierarchicalIndex,
                     text: cleanText,
                     subItems: subItems || []
                  };
                  
                  console.log(`=== PARSE HTML: Created item ===`, {
                     id: itemId,
                     index: hierarchicalIndex,
                     textPreview: cleanText.substring(0, 50),
                     hasSubItems: (subItems?.length || 0) > 0,
                  });
                  
                  itemsMap[itemId] = itemData;
                  items.push(itemData);
               }
            }
            
            return items;
         };
         
         topLevelLists.forEach((list, idx) => {
            console.log(`=== PARSE HTML: Processing top level list ${idx + 1} ===`);
            convertListItems(list, [], true);
         });
         
         console.log('=== PARSE HTML: Final itemsMap ===', {
            totalItems: Object.keys(itemsMap).length,
            sampleItems: Object.values(itemsMap).slice(0, 5).map(item => ({
               id: item.id,
               index: item.index,
               text: item.text?.substring(0, 50),
            })),
         });
         
         return { items: itemsMap };
      } catch (error) {
         console.error('=== PARSE HTML: Error parsing HTML content ===', error);
         return { items: {} };
      }
   }, []);

   // Parse template data to create a map of item numbers to text
   const parseTemplateData = useCallback((templateData) => {
      console.log('=== PARSE TEMPLATE: Starting parseTemplateData ===', {
         hasData: !!templateData,
         isArray: Array.isArray(templateData),
         length: Array.isArray(templateData) ? templateData.length : 'N/A',
         firstFewFields: Array.isArray(templateData) ? templateData.slice(0, 10) : templateData,
      });

      if (!templateData || !Array.isArray(templateData)) {
         console.warn('=== PARSE TEMPLATE: Invalid template data ===', {
            type: typeof templateData,
            isArray: Array.isArray(templateData),
            value: templateData,
         });
         setItemTextMap({});
         return;
      }

      const sectionMap = {};
      const titlesMap = {}; // Map to store section titles
      let currentSection = null;
      let currentMainSection = null;
      let mainSectionHeading = null; // Store main section heading (e.g., "MANAGEMENT AND ADMINISTRATIVE FUNCTIONS")

      console.log('=== PARSE TEMPLATE: Iterating through template fields ===', {
         totalFields: templateData.length,
      });

      templateData.forEach((field, index) => {
         if (index < 20) { // Log first 20 fields for debugging
            console.log(`=== PARSE TEMPLATE: Field ${index} ===`, {
               type: field.type,
               value: field.value?.substring ? field.value.substring(0, 100) : field.value,
            });
                        }
                        
         if (field.type === 'heading_no') {
            const sectionNum = String(field.value);
            console.log(`=== PARSE TEMPLATE: Found heading_no "${sectionNum}" ===`, {
               index,
               currentMainSection,
            });
            
            if (['1', '2', '3', '4', '5', '6', '7', '8'].includes(sectionNum)) {
               if (index + 1 < templateData.length && templateData[index + 1].type === 'heading') {
                  currentMainSection = sectionNum;
                  mainSectionHeading = templateData[index + 1].value; // Store main heading
                  console.log(`=== PARSE TEMPLATE: Set currentMainSection to "${sectionNum}", mainHeading: "${mainSectionHeading}" ===`);
                  return;
                           }
                        }

            if (sectionNum.includes('.') && currentMainSection) {
               const nextField = index + 1 < templateData.length ? templateData[index + 1] : null;
               if (nextField && nextField.type === 'subheading') {
                  currentSection = sectionNum;
                  if (!sectionMap[currentSection]) {
                     sectionMap[currentSection] = {
                        editorContent: null
                     };
                  }
                  // Create section title: "MAIN HEADING - SECTION_NUM SUBHEADING"
                  const subheadingText = nextField.value || '';
                  const sectionLabel = mainSectionHeading 
                     ? `${mainSectionHeading} - ${sectionNum} ${subheadingText}`
                     : `${sectionNum} ${subheadingText}`;
                  titlesMap[currentSection] = sectionLabel;
                  console.log(`=== PARSE TEMPLATE: Set currentSection to "${sectionNum}", title: "${sectionLabel}" ===`);
                  return;
               }
            }
         }

         if (field.type === 'subheading_no' && currentMainSection) {
            const headingNo = String(field.value);
            if (headingNo.includes('.')) {
               currentSection = headingNo;
               if (!sectionMap[currentSection]) {
                  sectionMap[currentSection] = {
                     editorContent: null
                  };
               }
               // Get subheading text from next field
               const nextField = index + 1 < templateData.length ? templateData[index + 1] : null;
               const subheadingText = (nextField && nextField.type === 'subheading') ? nextField.value : '';
               const sectionLabel = mainSectionHeading 
                  ? `${mainSectionHeading} - ${headingNo} ${subheadingText}`
                  : `${headingNo} ${subheadingText}`;
               titlesMap[currentSection] = sectionLabel;
               console.log(`=== PARSE TEMPLATE: Found subheading_no "${headingNo}", set currentSection, title: "${sectionLabel}" ===`);
               return;
            }
         }

         if (field.type === 'editor' && currentSection && currentMainSection) {
            if (sectionMap[currentSection]) {
               sectionMap[currentSection].editorContent = field.value;
               console.log(`=== PARSE TEMPLATE: Added editor content to section "${currentSection}" ===`, {
                  contentLength: field.value ? field.value.length : 0,
                  contentPreview: field.value ? field.value.substring(0, 200) : null,
               });
                  }
               }
            });
      
      // Store section titles
      setSectionTitles(titlesMap);

      console.log('=== PARSE TEMPLATE: Section map created ===', {
         sectionKeys: Object.keys(sectionMap),
         sectionsWithContent: Object.keys(sectionMap).filter(key => sectionMap[key].editorContent),
         sectionDetails: Object.entries(sectionMap).map(([key, value]) => ({
            key,
            hasContent: !!value.editorContent,
            contentLength: value.editorContent ? value.editorContent.length : 0,
         })),
      });

      // Parse each section's content and build item text map
      const textMap = {};
      Object.keys(sectionMap).forEach(sectionKey => {
         const sectionInfo = sectionMap[sectionKey];
         console.log(`=== PARSE TEMPLATE: Processing section ${sectionKey} ===`, {
            hasEditorContent: !!sectionInfo.editorContent,
            contentLength: sectionInfo.editorContent ? sectionInfo.editorContent.length : 0,
            contentPreview: sectionInfo.editorContent ? sectionInfo.editorContent.substring(0, 300) : null,
         });
         
         if (sectionInfo.editorContent) {
            const parsedContent = parseHTMLContent(sectionInfo.editorContent);
            const itemsMap = parsedContent?.items || {};
            
            console.log(`=== PARSE TEMPLATE: Parsed HTML for section ${sectionKey} ===`, {
               itemsCount: Object.keys(itemsMap).length,
               itemIds: Object.keys(itemsMap).slice(0, 5),
               sampleItems: Object.values(itemsMap).slice(0, 3).map(item => ({
                  id: item.id,
                  index: item.index,
                  text: item.text?.substring(0, 50),
                  subItemsCount: item.subItems?.length || 0,
               })),
            });
            
            // Build map: hierarchicalIndex -> text
            // IMPORTANT: Prefix item indices with section key (e.g., "1.1" + "." + "1" = "1.1.1")
            Object.values(itemsMap).forEach(item => {
               if (item.index && item.text) {
                  // Create full item number by combining section key with item index
                  // For section "1.1" and item index "1", this becomes "1.1.1"
                  const fullItemNumber = `${sectionKey}.${item.index}`;
                  textMap[fullItemNumber] = item.text;
                  
                  // Also map the "-main" variant (e.g., "1.1.1-main")
                  textMap[`${fullItemNumber}-main`] = item.text;
                  
                  console.log(`=== PARSE TEMPLATE: Mapped ${fullItemNumber} (from section ${sectionKey}, item ${item.index}) -> ${item.text.substring(0, 50)}... ===`);
                  
                  // Also map sub-items with full path - support both letter AND numeric suffixes
                  if (item.subItems && Array.isArray(item.subItems)) {
                     item.subItems.forEach((subItem, subIndex) => {
                        if (subItem.index && subItem.text) {
                           // The subItem.index is hierarchical like "1.1", "1.2", etc., where:
                           // - "1.1" means it's the first sub-item of main item "1"
                           // - "1.2" means it's the second sub-item of main item "1"
                           const indexParts = subItem.index.split('.');
                           const lastPart = indexParts[indexParts.length - 1];
                           const numericIndex = parseInt(lastPart, 10);
                           
                           if (!isNaN(numericIndex) && numericIndex > 0) {
                              // Map with LETTER suffix (e.g., "1.1.1.a") for legacy support
                              const letter = String.fromCharCode(96 + numericIndex); // 'a' = 97, so 1 -> 97, 2 -> 98, etc.
                              const fullSubItemNumberLetter = `${fullItemNumber}.${letter}`;
                              textMap[fullSubItemNumberLetter] = subItem.text;
                              
                              // ALSO map with NUMERIC suffix (e.g., "1.1.1.1") for new format
                              const fullSubItemNumberNumeric = `${fullItemNumber}.${numericIndex}`;
                              textMap[fullSubItemNumberNumeric] = subItem.text;
                              
                              console.log(`=== PARSE TEMPLATE: Mapped sub-item ${fullSubItemNumberLetter} AND ${fullSubItemNumberNumeric} (from section ${sectionKey}, main item ${item.index}, sub-item index ${subItem.index}) -> ${subItem.text.substring(0, 50)}... ===`);
                           } else {
                              console.warn(`=== PARSE TEMPLATE: Could not convert sub-item index "${subItem.index}" to suffix ===`);
                           }
                        }
                     });
                  }
               }
            });
         } else {
            console.warn(`=== PARSE TEMPLATE: Section ${sectionKey} has no editor content ===`);
         }
      });

      console.log('=== PARSE TEMPLATE: Final textMap ===', {
         totalItems: Object.keys(textMap).length,
         sampleKeys: Object.keys(textMap).slice(0, 10),
         sampleEntries: Object.entries(textMap).slice(0, 5).map(([key, value]) => ({
            key,
            text: value.substring(0, 50),
         })),
         allKeys: Object.keys(textMap),
      });

      setItemTextMap(textMap);
   }, [parseHTMLContent]);

   // --- Edit agreement (template-based, same format as createSGHATemplate) ---
   const coerceTemplateFields = useCallback((rawFields) => {
      if (!rawFields) return [];
      let fields = rawFields;
      if (typeof fields === 'string') {
         try {
            fields = JSON.parse(fields);
         } catch (e) {
            return [];
         }
      }
      if (!Array.isArray(fields)) return [];

      const normalizeValue = (type, value) => {
         if (type === 'editor' && value && typeof value === 'object') {
            if (typeof value.htmlValue === 'string') return value.htmlValue;
         }
         return value ?? '';
      };

      return fields
         .map((f, idx) => {
            if (!f || typeof f !== 'object') return null;
            const type = f.type ?? f.fieldType ?? f.field_type ?? f.kind;
            const safeType = type || 'editor';
            const id = f.id ?? f._id ?? f.fieldId ?? f.field_id ?? (Date.now() + idx);
            const label =
               f.label ||
               (safeType === 'heading_no'
                  ? 'Heading No.'
                  : safeType === 'heading'
                     ? 'Heading'
                     : safeType === 'subheading_no'
                        ? 'Subheading No.'
                        : safeType === 'subheading'
                           ? 'Sub-heading'
                           : safeType === 'textarea'
                              ? 'Text'
                              : safeType === 'table'
                                 ? 'Table'
                                 : 'Content');
            const value = normalizeValue(
               safeType,
               f.value ?? f.text ?? f.val ?? f.content ?? f.body
            );

            return {
               ...f,
               id,
               type: safeType,
               label,
               value,
               checkboxValue: f.checkboxValue ?? f.checkbox_value ?? [],
               checkboxConfig: f.checkboxConfig ?? f.checkbox_config ?? {},
               commentConfig: f.commentConfig ?? f.comment_config ?? {},
               variableDefaults: f.variableDefaults ?? f.variable_defaults ?? {},
            };
         })
         .filter(Boolean);
   }, []);

   const getNextHeadingNumber = (currentFields) => {
      let maxNumber = 0;
      currentFields.forEach((field, index) => {
         if (field.type === 'heading_no' && field.value && !field.value.includes('.') &&
            index + 1 < currentFields.length && (currentFields[index + 1].type === 'heading' || currentFields[index + 1].type === 'subheading')) {
            const num = parseInt(field.value, 10);
            if (!isNaN(num) && num > maxNumber) maxNumber = num;
         }
      });
      return maxNumber + 1;
   };

   const getNextSubheadingNumber = (currentFields) => {
      let lastHeadingNumber = 0;
      let lastHeadingIndex = -1;
      for (let i = 0; i < currentFields.length; i++) {
         if (currentFields[i].type === 'heading_no' && currentFields[i].value &&
            i + 1 < currentFields.length && currentFields[i + 1].type === 'heading') {
            const num = parseInt(currentFields[i].value, 10);
            if (!isNaN(num) && !String(currentFields[i].value).includes('.')) {
               lastHeadingNumber = num;
               lastHeadingIndex = i;
            }
         }
      }
      if (lastHeadingIndex === -1) lastHeadingNumber = 1;
      let subheadingCount = 0;
      if (lastHeadingIndex >= 0) {
         for (let i = lastHeadingIndex + 1; i < currentFields.length; i++) {
            if (currentFields[i].type === 'heading_no' && currentFields[i].value && String(currentFields[i].value).includes('.')) {
               const parts = String(currentFields[i].value).split('.');
               if (parts.length === 2 && parseInt(parts[0], 10) === lastHeadingNumber) {
                  const subNum = parseInt(parts[1], 10);
                  if (!isNaN(subNum) && subNum > subheadingCount) subheadingCount = subNum;
               }
            }
         }
      }
      return `${lastHeadingNumber}.${subheadingCount + 1}`;
   };

   const addEditField = (type, label) => {
      const currentFields = [...editFields];
      let newFields = [];
      if (type === 'heading') {
         const nextNum = getNextHeadingNumber(currentFields);
         newFields.push({ id: Date.now(), type: 'heading_no', label: 'Heading No.', value: nextNum.toString(), checkboxValue: [] });
      }
      if (type === 'subheading') {
         const nextNum = getNextSubheadingNumber(currentFields);
         newFields.push({ id: Date.now(), type: 'heading_no', label: 'Subheading No.', value: nextNum, checkboxValue: [] });
      }
      const newField = type === 'table'
         ? { id: Date.now() + (newFields.length * 1000), type, label, rows: [{ id: Date.now() + (newFields.length * 1000) + 1, checked: false, section: '', description: '' }] }
         : type === 'editor'
            ? { id: Date.now() + (newFields.length * 1000), type, label, value: '', checkboxValue: [], checkboxConfig: {}, commentConfig: {}, variableDefaults: {} }
            : { id: Date.now() + (newFields.length * 1000), type, label, value: '', checkboxValue: [] };
      newFields.push(newField);
      setEditFields([...currentFields, ...newFields]);
   };

   const handleEditChange = (id, value) => {
      setEditFields(prev => prev.map(f => {
         if (f.id === id) {
            if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
               return { ...f, value: value.htmlValue ?? f.value ?? '', checkboxConfig: value.checkboxConfig ?? f.checkboxConfig ?? {}, commentConfig: value.commentConfig ?? f.commentConfig ?? {}, variableDefaults: value.variableDefaults ?? f.variableDefaults ?? {} };
            }
            return { ...f, value };
         }
         return f;
      }));
   };

   const handleEditCheckboxChange = (id, option) => {
      setEditFields(prev => prev.map(f =>
         f.id === id ? { ...f, checkboxValue: f.checkboxValue?.includes(option) ? (f.checkboxValue.filter(o => o !== option)) : [...(f.checkboxValue || []), option] } : f
      ));
   };

   const addEditTableRow = (fieldId) => {
      setEditFields(prev => prev.map(f =>
         f.id === fieldId ? { ...f, rows: [...(f.rows || []), { id: Date.now(), checked: false, section: '', description: '' }] } : f
      ));
   };

   const deleteEditTableRow = (fieldId, rowId) => {
      setEditFields(prev => prev.map(f => f.id === fieldId ? { ...f, rows: (f.rows || []).filter(r => r.id !== rowId) } : f));
   };

   const handleEditTableRowChange = (fieldId, rowId, key, value) => {
      setEditFields(prev => prev.map(f =>
         f.id === fieldId ? { ...f, rows: (f.rows || []).map(r => r.id === rowId ? { ...r, [key]: value } : r) } : f
      ));
   };

   const deleteEditField = (id) => {
      setEditFields(prev => prev.filter(f => f.id !== id));
   };

   const openEditDialog = useCallback(async (submission) => {
      setEditSubmission(submission);
      setEditDialogVisible(true);
      setEditLoading(true);
      setEditNote('');
      setEditActiveDoc('Main Agreement');
      setEditFieldsByDoc({ 'Main Agreement': [], 'Annex A': [], 'Annex B': [] });
      setEditFields([]);
      try {
         const DEBUG_EDIT = (() => {
            try { return localStorage.getItem('DEBUG_EDIT_AGREEMENT') === '1'; } catch { return false; }
         })();

         const res = await api.get(`/api/client/annex-a-submissions/${submission.submission_id}/details`);
         if (res.data?.data) {
            const data = res.data.data;
            const selections = data.checkbox_selections || {};
            setEditTemplateData(selections);
            const templateNameRaw =
               selections?.template_name ??
               selections?.templateName ??
               data?.template_name ??
               data?.form_details?.template_name ??
               submission?.template_name ??
               submission?.templateName ??
               submission?.form_details?.template_name ??
               null;
            const templateName =
               typeof templateNameRaw === 'string' && templateNameRaw.trim() !== ''
                  ? templateNameRaw.trim()
                  : null;
            const stored = selections._templateFields;
            const isStoredObj = stored && typeof stored === 'object' && !Array.isArray(stored);

            if (DEBUG_EDIT) {
               console.debug('[Edit Agreement] details loaded', {
                  submission_id: submission?.submission_id,
                  agreement_year: submission?.agreement_year,
                  templateName,
                  storedType: typeof stored,
                  storedIsArray: Array.isArray(stored),
                  storedKeys: isStoredObj ? Object.keys(stored || {}) : null,
               });
            }

            /** DB/API may store template JSON as a bare array or wrapped ({ fields, items, ... }). */
            const extractTemplateContentArray = (parsed) => {
               if (parsed == null) return null;
               if (Array.isArray(parsed)) return parsed;
               if (typeof parsed === 'object') {
                  if (Array.isArray(parsed.fields)) return parsed.fields;
                  if (Array.isArray(parsed.items)) return parsed.items;
                  if (Array.isArray(parsed.templateFields)) return parsed.templateFields;
                  for (const v of Object.values(parsed)) {
                     if (
                        Array.isArray(v) &&
                        v.length > 0 &&
                        v[0] &&
                        typeof v[0] === 'object' &&
                        (v[0].type != null || v[0].fieldType != null || v[0].field_type != null)
                     ) {
                        return v;
                     }
                  }
               }
               return null;
            };

            const rawToFieldArray = (raw) => {
               if (raw == null) return null;
               let v = raw;
               if (typeof v === 'string') {
                  try {
                     v = JSON.parse(v);
                  } catch {
                     return null;
                  }
               }
               return extractTemplateContentArray(v);
            };

            if (isStoredObj) {
               const pickDocFields = (obj, doc) => {
                  if (!obj || typeof obj !== 'object') return null;
                  const candidates = [];
                  const base = String(doc);
                  candidates.push(base);
                  candidates.push(base.trim());
                  candidates.push(base.toLowerCase());
                  candidates.push(base.replace(/\s+/g, '').toLowerCase());
                  // common alternates
                  if (doc === 'Main Agreement') {
                     candidates.push('main');
                     candidates.push('mainAgreement');
                     candidates.push('main_agreement');
                     candidates.push('mainagreement');
                     candidates.push('Main');
                  }
                  if (doc === 'Annex A') {
                     candidates.push('annexA');
                     candidates.push('annex_a');
                     candidates.push('annex a');
                     candidates.push('Annex-A');
                  }
                  if (doc === 'Annex B') {
                     candidates.push('annexB');
                     candidates.push('annex_b');
                     candidates.push('annex b');
                     candidates.push('Annex-B');
                  }

                  // build lookup map of keys normalized
                  const keys = Object.keys(obj);
                  const norm = (k) => String(k).trim().toLowerCase().replace(/\s+/g, '').replace(/[-_]/g, '');
                  const byNorm = new Map(keys.map((k) => [norm(k), k]));
                  for (const c of candidates) {
                     const direct = obj[c];
                     if (direct != null) return direct;
                     const k2 = byNorm.get(norm(c));
                     if (k2 != null) return obj[k2];
                  }
                  return null;
               };

               let map = {
                  'Main Agreement': coerceTemplateFields(rawToFieldArray(pickDocFields(stored, 'Main Agreement')) || []),
                  'Annex A': coerceTemplateFields(rawToFieldArray(pickDocFields(stored, 'Annex A')) || []),
                  'Annex B': coerceTemplateFields(rawToFieldArray(pickDocFields(stored, 'Annex B')) || []),
               };
               let hasAny = map['Main Agreement'].length || map['Annex A'].length || map['Annex B'].length;

               // If keys did not match known names, infer document from each stored key (e.g. camelCase or legacy labels).
               if (!hasAny) {
                  const normKey = (k) =>
                     String(k).trim().toLowerCase().replace(/\s+/g, '').replace(/[-_]/g, '');
                  const inferDoc = (key) => {
                     const n = normKey(key);
                     if (n.includes('annexb') || n === 'annexb') return 'Annex B';
                     if (n.includes('annexa') || n === 'annexa' || n.includes('annex')) return 'Annex A';
                     if (n.includes('main') || n.includes('agreement')) return 'Main Agreement';
                     return null;
                  };
                  const merged = { ...map };
                  for (const [k, v] of Object.entries(stored)) {
                     const doc = inferDoc(k);
                     if (!doc || merged[doc].length) continue;
                     const arr = rawToFieldArray(v);
                     if (arr && arr.length) merged[doc] = coerceTemplateFields(arr);
                  }
                  map = merged;
                  hasAny = map['Main Agreement'].length || map['Annex A'].length || map['Annex B'].length;
               }
               if (DEBUG_EDIT) {
                  console.debug('[Edit Agreement] parsed stored _templateFields map', {
                     main: map['Main Agreement']?.length,
                     annexA: map['Annex A']?.length,
                     annexB: map['Annex B']?.length,
                     hasAny,
                  });
               }
               if (hasAny) {
                  submissionHadTemplateFieldsRef.current = true;
                  setEditFieldsByDoc(map);
                  initialEditFieldsRef.current = JSON.parse(JSON.stringify(map));
                  const firstDoc = map['Main Agreement'].length ? 'Main Agreement' : (map['Annex A'].length ? 'Annex A' : 'Annex B');
                  setEditActiveDoc(firstDoc);
                  setEditFields(map[firstDoc] || []);
                  return;
               }
            }

            const hydratedTemplateFields = coerceTemplateFields(rawToFieldArray(stored) || []);
            if (hydratedTemplateFields.length > 0) {
               submissionHadTemplateFieldsRef.current = true;
               // legacy: treat stored array as Annex A
               const map = { 'Main Agreement': [], 'Annex A': hydratedTemplateFields, 'Annex B': [] };
               setEditFieldsByDoc(map);
               initialEditFieldsRef.current = JSON.parse(JSON.stringify(map));
               setEditActiveDoc('Annex A');
               setEditFields(hydratedTemplateFields);
            } else {
               submissionHadTemplateFieldsRef.current = false;
               try {
                  const year = parseInt(String(data.agreement_year ?? submission.agreement_year ?? 2025), 10) || 2025;
                  const getContentArray = (r) => {
                     const c = r?.data?.data?.content;
                     if (c == null) return null;
                     let parsed;
                     try {
                        parsed = typeof c === 'string' ? JSON.parse(c) : c;
                     } catch {
                        return null;
                     }
                     return extractTemplateContentArray(parsed);
                  };
                  /** Try named template row first, then default (template_name null) so we still load year defaults. */
                  const fetchFieldsForDocType = async (type) => {
                     const url = `/sgha_template_content/get/${year}/${encodeURIComponent(type)}/Section Template`;
                     const paramSets = templateName
                        ? [{ template_name: templateName }, {}]
                        : [{}];
                     for (const params of paramSets) {
                        try {
                           const r = await api.get(url, { params });
                           const arr = getContentArray(r);
                           if (arr && arr.length) return arr;
                        } catch (e) {
                           /* try next */
                        }
                     }
                     return null;
                  };

                  const loaded = { 'Main Agreement': [], 'Annex A': [], 'Annex B': [] };
                  for (const doc of ['Main Agreement', 'Annex A', 'Annex B']) {
                     const arr = await fetchFieldsForDocType(doc);
                     if (arr) loaded[doc] = coerceTemplateFields(arr);
                  }

                  if (DEBUG_EDIT) {
                     console.debug('[Edit Agreement] fallback templates loaded', {
                        year,
                        templateName,
                        main: loaded['Main Agreement']?.length,
                        annexA: loaded['Annex A']?.length,
                        annexB: loaded['Annex B']?.length,
                     });
                  }

                  setEditFieldsByDoc(loaded);
                  initialEditFieldsRef.current = JSON.parse(JSON.stringify(loaded));
                  const firstDoc = loaded['Main Agreement'].length ? 'Main Agreement' : (loaded['Annex A'].length ? 'Annex A' : 'Annex B');
                  setEditActiveDoc(firstDoc);
                  setEditFields(loaded[firstDoc] || []);
               } catch (templateErr) {
                  console.error('Error loading template:', templateErr);
                  setEditFields([]);
                  setEditFieldsByDoc({ 'Main Agreement': [], 'Annex A': [], 'Annex B': [] });
                  initialEditFieldsRef.current = { 'Main Agreement': [], 'Annex A': [], 'Annex B': [] };
               }
            }
         }
      } catch (err) {
         console.error('Error opening edit dialog:', err);
         setEditDialogVisible(false);
      } finally {
         setEditLoading(false);
      }
   }, [coerceTemplateFields]);

   const handleSaveEdit = async () => {
      if (!editSubmission) return;
      setEditSaving(true);
      try {
         // Persist current doc edits before saving
         const nextMap = { ...(editFieldsByDoc || {}) };
         nextMap[editActiveDoc] = Array.isArray(editFields) ? editFields : [];
         setEditFieldsByDoc(nextMap);

         const updatedSelections = { ...(editTemplateData || {}), _templateFields: nextMap };
         const payload = {
            checkbox_selections: updatedSelections,
            editor_type: 'Employee',
            editor_id: userId,
            editor_name: username || 'Unknown',
            edit_note: editNote || undefined,
         };
         if (!submissionHadTemplateFieldsRef.current && initialEditFieldsRef.current) {
            payload.previous_template_fields = initialEditFieldsRef.current;
         }
         const res = await api.put(`/api/client/annex-a-submissions/${editSubmission.submission_id}/edit`, payload);
         const newStatus = res.data?.data?.status ?? (editSubmission.status === 'Pending' ? 'In Progress' : editSubmission.status);
         const wasPending = editSubmission.status === 'Pending';
         setSubmissions(prev => prev.map(sub =>
            sub.submission_id === editSubmission.submission_id
               ? { ...sub, checkbox_selections: updatedSelections, status: newStatus, updated_at: new Date().toISOString() }
               : sub
         ));
         if (wasPending && newStatus === 'In Progress') {
            setStatusCounts(prev => ({
               ...prev,
               Pending: Math.max(0, (prev.Pending || 0) - 1),
               'In Progress': (prev['In Progress'] || 0) + 1,
            }));
         }
         setEditTemplateData(updatedSelections);
         setEditDialogVisible(false);
         setEditSubmission(null);
         setEditFields([]);
         setEditFieldsByDoc({ 'Main Agreement': [], 'Annex A': [], 'Annex B': [] });
         setEditActiveDoc('Main Agreement');
         setEditNote('');
         setEditTemplateData(null);
         initialEditFieldsRef.current = null;
         submissionHadTemplateFieldsRef.current = false;
         await fetchSubmissions();
      } catch (err) {
         console.error('Error saving edit:', err);
         if (err.response?.status === 400 && err.response?.data?.error === 'No changes') {
            showWarn('No changes detected.');
         } else {
            showError('Failed to save changes. Please try again.');
         }
      } finally {
         setEditSaving(false);
      }
   };

   const renderEditField = (field) => {
      let extraStyle = {};
      if (field.type === 'subheading') extraStyle = { paddingLeft: '15px' };
      if (field.type === 'sub_child') extraStyle = { paddingLeft: '25px' };
      switch (field.type) {
         case 'textarea':
            return (
               <InputTextarea rows={3} value={field.value || ''} onChange={(e) => handleEditChange(field.id, e.target.value)} placeholder={field.label} className="w-100" style={extraStyle} />
            );
         case 'editor':
            return (
               <CustomEditor
                  value={{ htmlValue: field.value || '', checkboxConfig: field.checkboxConfig || {}, commentConfig: field.commentConfig || {}, variableDefaults: field.variableDefaults || {} }}
                  onTextChange={(e) => handleEditChange(field.id, e)}
                  style={{ width: '100%', ...extraStyle }}
                  placeholder="Start typing your content..."
               />
            );
         case 'checkbox':
            return (
               <div className="d-flex gap-3" style={extraStyle}>
                  <div className="d-flex align-items-center gap-1">
                     <Checkbox inputId={`edit-yes-${field.id}`} checked={(field.checkboxValue || []).includes('Yes')} onChange={() => handleEditCheckboxChange(field.id, 'Yes')} />
                     <label htmlFor={`edit-yes-${field.id}`}>Yes</label>
                  </div>
                  <div className="d-flex align-items-center gap-1">
                     <Checkbox inputId={`edit-no-${field.id}`} checked={(field.checkboxValue || []).includes('No')} onChange={() => handleEditCheckboxChange(field.id, 'No')} />
                     <label htmlFor={`edit-no-${field.id}`}>No</label>
                  </div>
               </div>
            );
         case 'table':
            return (
               <div style={extraStyle}>
                  <table className="table table-bordered">
                     <thead><tr><th style={{ width: '50px' }}></th><th>Section</th><th>Description</th><th style={{ width: '50px' }}></th></tr></thead>
                     <tbody>
                        {(field.rows || []).map((row) => (
                           <tr key={row.id}>
                              <td><Checkbox checked={row.checked} onChange={(e) => handleEditTableRowChange(field.id, row.id, 'checked', e.checked)} /></td>
                              <td><InputText value={row.section || ''} onChange={(e) => handleEditTableRowChange(field.id, row.id, 'section', e.target.value)} className="w-100" /></td>
                              <td><InputTextarea value={row.description || ''} onChange={(e) => handleEditTableRowChange(field.id, row.id, 'description', e.target.value)} rows={2} className="w-100" /></td>
                              <td><Button icon="pi pi-trash" severity="danger" className="p-0 border-0" text style={{ width: '30px', height: '30px', fontSize: '12px' }} onClick={() => deleteEditTableRow(field.id, row.id)} /></td>
                           </tr>
                        ))}
                     </tbody>
                  </table>
                  <div className="d-flex justify-content-end">
                     <Button label="Add Row" icon="pi pi-plus" severity="info" className="py-1 px-2 border-0" style={{ fontSize: '14px', borderRadius: '5px' }} text onClick={() => addEditTableRow(field.id)} />
                  </div>
               </div>
            );
         default:
            return (
               <InputText value={field.value || ''} onChange={(e) => handleEditChange(field.id, e.target.value)} placeholder={field.label} className="w-100" style={extraStyle} />
            );
      }
   };

   // History: fetch and show what was changed
   const fetchEditHistory = async (submissionId) => {
      try {
         setHistoryLoading(true);
         const res = await api.get(`/api/client/annex-a-submissions/${submissionId}/history`);
         setEditHistory(res.data?.data || []);
      } catch (err) {
         console.error('Error fetching edit history:', err);
         setEditHistory([]);
      } finally {
         setHistoryLoading(false);
      }
   };

   const openHistoryDialog = (submission) => {
      const el = document.activeElement;
      if (el) {
         el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
         el.blur();
      }
      setHistorySubmission(submission);
      setHistoryDialogVisible(true);
      fetchEditHistory(submission.submission_id);
   };

   const renderChangesSummary = (changes) => {
      if (!changes) return <p className="text-muted mb-0">No changes recorded</p>;
      const { added = [], removed = [], modified = [] } = changes;
      const total = added.length + removed.length + modified.length;
      if (total === 0) return <p className="text-muted mb-0">No changes</p>;
      return (
         <div className="changes-summary">
            {added.length > 0 && (
               <div className="mb-2">
                  <small className="fw-bold" style={{ color: '#22c55e' }}><i className="pi pi-plus-circle me-1" />Added ({added.length})</small>
                  {added.map((item, idx) => (
                     <div key={idx} className="ms-3 mt-1 p-2 rounded" style={{ backgroundColor: '#dcfce7', fontSize: '12px', borderLeft: '3px solid #22c55e' }}>
                        <div style={{ color: '#15803d', fontWeight: 600 }}>{item.fieldLabel || item.key || 'Field'}</div>
                        {item.value && typeof item.value === 'string' && item.value.length > 0 && <div className="mt-1" style={{ color: '#166534', fontSize: '11px' }}>Value: &quot;{item.value}&quot;</div>}
                     </div>
                  ))}
               </div>
            )}
            {removed.length > 0 && (
               <div className="mb-2">
                  <small className="fw-bold" style={{ color: '#ef4444' }}><i className="pi pi-minus-circle me-1" />Removed ({removed.length})</small>
                  {removed.map((item, idx) => (
                     <div key={idx} className="ms-3 mt-1 p-2 rounded" style={{ backgroundColor: '#fee2e2', fontSize: '12px', borderLeft: '3px solid #ef4444' }}>
                        <div style={{ color: '#b91c1c', fontWeight: 600, textDecoration: 'line-through' }}>{item.fieldLabel || item.key || 'Field'}</div>
                     </div>
                  ))}
               </div>
            )}
            {modified.length > 0 && (
               <div className="mb-2">
                  <small className="fw-bold" style={{ color: '#f59e0b' }}><i className="pi pi-pencil me-1" />Modified ({modified.length})</small>
                  {modified.map((item, idx) => (
                     <div key={idx} className="ms-3 mt-1 p-2 rounded" style={{ backgroundColor: '#fef3c7', fontSize: '12px', borderLeft: '3px solid #f59e0b' }}>
                        <div style={{ color: '#92400e', fontWeight: 600, marginBottom: '4px' }}>{item.fieldLabel || item.key || 'Field'}</div>
                        {item.details?.map((detail, dIdx) => (
                           <div key={dIdx} className="mt-1 ps-2" style={{ fontSize: '11px', borderLeft: '2px solid #fbbf24' }}>
                              <span style={{ color: '#78350f', fontWeight: 500 }}>{detail.property}: </span>
                              <div style={{ marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                 {detail.from != null && (
                                    <div style={{ maxHeight: '200px', overflowY: 'auto', padding: '6px 8px', backgroundColor: 'rgba(185,28,28,0.06)', borderRadius: '4px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '11px', color: '#b91c1c', textDecoration: 'line-through' }}>
                                       {String(detail.from)}
                                    </div>
                                 )}
                                 <span style={{ color: '#808080', alignSelf: 'flex-start' }}>→</span>
                                 <div style={{ maxHeight: '200px', overflowY: 'auto', padding: '6px 8px', backgroundColor: 'rgba(21,128,61,0.06)', borderRadius: '4px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '11px', color: '#15803d', fontWeight: 500 }}>
                                    {String(detail.to)}
                                 </div>
                              </div>
                           </div>
                        ))}
                     </div>
                  ))}
               </div>
            )}
         </div>
      );
   };

   useEffect(() => {
      try {
         const socket = getSocket();
         if (socket) {
            const handler = (data) => {
               if (historySubmission && data.submission_id === historySubmission.submission_id) fetchEditHistory(historySubmission.submission_id);
            };
            socket.on('submission-edited', handler);
            return () => socket.off('submission-edited', handler);
         }
      } catch (e) {}
   }, [historySubmission]);

   // Fetch variables when a row is expanded
   const fetchVariables = useCallback(async (submissionId) => {
      try {
         setLoadingVariables(prev => ({ ...prev, [submissionId]: true }));
         const response = await api.get(
            `/api/client/annex-a-submissions/${submissionId}/variables/template`
         );

         if (response.data?.data) {
            setSubmissionVariables(prev => ({
               ...prev,
               [submissionId]: response.data.data.variables || {},
            }));
            setTemplateVariables(prev => ({
               ...prev,
               [submissionId]: response.data.data.templateVariables || [],
            }));
         }
      } catch (error) {
         console.error('Error fetching variables:', error);
         setSubmissionVariables(prev => ({ ...prev, [submissionId]: {} }));
         setTemplateVariables(prev => ({ ...prev, [submissionId]: [] }));
      } finally {
         setLoadingVariables(prev => ({ ...prev, [submissionId]: false }));
      }
   }, []);

   // Status options for dropdown
   const statusOptions = useMemo(() => [
      { name: "Pending", code: "Pending" },
      { name: "In Progress", code: "In Progress" },
      { name: "Completed", code: "Completed" },
      { name: "Suspended", code: "Suspended" },
      { name: "Cancelled", code: "Cancelled" },
      { name: "Expired", code: "Expired" },
   ], []);

   // Fetch variables when dialog opens and initialize dates
   useEffect(() => {
      // Only fetch when dialog is visible AND we have a submission
      if (!visible || !selectedSubmission) {
         // Clear variables when dialog closes
         if (!visible) {
            setDialogVariables({});
            setDialogTemplateVariables([]);
            setLoadingDialogVariables(false);
            setDialogCustomClauses([]);
            setClauseDrafts({});
            setEffectiveStartDate(null);
            setEffectiveEndDate(null);
         }
         return;
      }

      // Initialize status from submission
      if (selectedSubmission.status) {
         const currentStatusOption = statusOptions.find(option => option.code === selectedSubmission.status);
         if (currentStatusOption) {
            setSelectedStatus(currentStatusOption);
         }
      }

      // Initialize dates from submission
      if (selectedSubmission.effective_from) {
         setEffectiveStartDate(new Date(selectedSubmission.effective_from));
      } else {
         setEffectiveStartDate(null);
      }
      
      if (selectedSubmission.effective_to) {
         setEffectiveEndDate(new Date(selectedSubmission.effective_to));
      } else {
         setEffectiveEndDate(null);
      }

      const fetchDialogVariables = async () => {
         try {
            setLoadingDialogVariables(true);
            const response = await api.get(
               `/api/client/annex-a-submissions/${selectedSubmission.submission_id}/variables/template`
            );

            console.log('Variables API Response:', response.data);
            
            if (response.data?.data) {
               const variables = response.data.data.variables || {};
               const templateVars = response.data.data.templateVariables || [];
               
               console.log('[Status Dialog] Variables API loaded', {
                  variables,
                  templateVariables: templateVars,
                  templateVariablesCount: templateVars.length,
                  submission_id: selectedSubmission.submission_id,
               });
               
               setDialogVariables(variables);
               setDialogTemplateVariables(templateVars);
            } else {
               console.warn('[Status Dialog] No data in response:', response.data);
               setDialogVariables({});
               setDialogTemplateVariables([]);
            }
         } catch (error) {
            console.error('Error fetching variables:', error);
            setDialogVariables({});
            setDialogTemplateVariables([]);
         } finally {
            setLoadingDialogVariables(false);
         }
      };

      const fetchCustomClauses = async () => {
         try {
            const res = await api.get(
               `/api/client/annex-a-submissions/${selectedSubmission.submission_id}/custom-clauses`,
            );
            const rows = (res.data?.data || []).filter(
               (c) => c.source !== "indothai",
            );
            setDialogCustomClauses(rows);
            const drafts = {};
            rows.forEach((c) => {
               drafts[c.clause_id] = {
                  final_number: c.final_number || "",
                  admin_body: c.admin_body || c.body || "",
                  decline_reason: c.decline_reason || "",
               };
            });
            setClauseDrafts(drafts);
         } catch (err) {
            console.warn("custom clauses load failed:", err);
            setDialogCustomClauses([]);
            setClauseDrafts({});
         }
      };

      fetchDialogVariables();
      fetchCustomClauses();
   }, [visible, selectedSubmission, statusOptions]);

   // Fetch template data when a row is expanded
   useEffect(() => {
      const fetchTemplateData = async () => {
         if (!expandedRow) {
            console.log('=== TEMPLATE DATA: Row collapsed, clearing itemTextMap ===');
            setItemTextMap({});
            setSectionTitles({});
            return;
      }

         // Fetch variables for this submission
         fetchVariables(expandedRow);

         console.log('=== TEMPLATE DATA: Fetching template data for expanded row ===', expandedRow);
         
         try {
            setLoadingTemplate(true);
            const response = await api.get(
               `/sgha_template_content/get/2025/Annex A/Section Template`
            );

            console.log('=== TEMPLATE DATA: API Response ===', {
               hasData: !!response.data,
               hasContent: !!response.data?.data?.content,
               responseKeys: response.data ? Object.keys(response.data) : [],
               fullResponse: response.data,
            });
            
            if (response.data?.data?.content) {
               const content = response.data.data.content;
               console.log('=== TEMPLATE DATA: Raw content ===', {
                  type: typeof content,
                  isString: typeof content === 'string',
                  length: typeof content === 'string' ? content.length : 'N/A',
                  preview: typeof content === 'string' ? content.substring(0, 500) : content,
               });
               
               let parsedContent;
               try {
                  parsedContent = typeof content === 'string' 
                     ? JSON.parse(content) 
                     : content;
               } catch (parseError) {
                  console.error('=== TEMPLATE DATA: Error parsing content ===', parseError);
                  setItemTextMap({});
                  return;
               }
               
               console.log('=== TEMPLATE DATA: Parsed content ===', {
                  isArray: Array.isArray(parsedContent),
                  length: Array.isArray(parsedContent) ? parsedContent.length : 'N/A',
                  firstFewItems: Array.isArray(parsedContent) ? parsedContent.slice(0, 5) : parsedContent,
                  fieldTypes: Array.isArray(parsedContent) ? parsedContent.slice(0, 20).map(f => f?.type).filter(Boolean) : [],
               });

               // Parse template data to extract item text
               parseTemplateData(parsedContent);
            } else {
               console.warn('=== TEMPLATE DATA: No content found in response ===', {
                  responseData: response.data,
                  dataData: response.data?.data,
                  content: response.data?.data?.content,
               });
            }
         } catch (error) {
            console.error("=== TEMPLATE DATA: Error fetching template data ===", error);
            setItemTextMap({});
         } finally {
            setLoadingTemplate(false);
         }
      };

      fetchTemplateData();
   }, [expandedRow, parseTemplateData, fetchVariables]);

   // Get text for an item number
   const getItemText = (itemNumber) => {
      if (!itemNumber) {
         console.log('=== GET ITEM TEXT: No item number provided ===');
         return null;
      }
      
      console.log(`=== GET ITEM TEXT: Looking for text for "${itemNumber}" ===`, {
         itemTextMapSize: Object.keys(itemTextMap).length,
         itemTextMapKeys: Object.keys(itemTextMap).slice(0, 10),
      });

      // Try direct match first
      if (itemTextMap[itemNumber]) {
         console.log(`=== GET ITEM TEXT: Found direct match for "${itemNumber}" ===`, itemTextMap[itemNumber].substring(0, 50));
         return itemTextMap[itemNumber];
      }
      
      // Handle special cases like "1.1.1-main"
      const cleanNumber = itemNumber.replace('-main', '');
      if (itemTextMap[cleanNumber]) {
         console.log(`=== GET ITEM TEXT: Found match after removing "-main" for "${itemNumber}" ===`, itemTextMap[cleanNumber].substring(0, 50));
         return itemTextMap[cleanNumber];
      }
      
      // For items with letter suffixes like "1.1.1.a", try to find parent and match
      const letterSuffixMatch = itemNumber.match(/^(\d+\.\d+\.\d+)\.([a-z]+)$/);
      if (letterSuffixMatch) {
         const parentNumber = letterSuffixMatch[1];
         const letter = letterSuffixMatch[2];
         console.log(`=== GET ITEM TEXT: Letter suffix match for "${itemNumber}", parent: "${parentNumber}", letter: "${letter}" ===`);
         
         // Try to find parent item and look for sub-items
         if (itemTextMap[parentNumber]) {
            // The text might be in the parent item's sub-items
            // For now, return parent text with letter indicator
            console.log(`=== GET ITEM TEXT: Found parent "${parentNumber}", returning parent text with letter ===`);
            return `${itemTextMap[parentNumber]} (${letter})`;
         } else {
            console.log(`=== GET ITEM TEXT: Parent "${parentNumber}" not found in itemTextMap ===`);
         }
      }
      
      // For items with NUMERIC sub-item suffix like "1.1.1.1", try to find in textMap or parent
      const numericSuffixMatch = itemNumber.match(/^(\d+\.\d+\.\d+)\.(\d+)$/);
      if (numericSuffixMatch) {
         const parentNumber = numericSuffixMatch[1];
         const numericSuffix = numericSuffixMatch[2];
         console.log(`=== GET ITEM TEXT: Numeric suffix match for "${itemNumber}", parent: "${parentNumber}", suffix: "${numericSuffix}" ===`);
         
         // Try direct match first (already mapped with numeric suffix)
         if (itemTextMap[itemNumber]) {
            return itemTextMap[itemNumber];
         }
         
         // Try to convert numeric to letter and find
         const letterIndex = parseInt(numericSuffix, 10);
         if (!isNaN(letterIndex) && letterIndex > 0) {
            const letter = String.fromCharCode(96 + letterIndex);
            const letterKey = `${parentNumber}.${letter}`;
            if (itemTextMap[letterKey]) {
               console.log(`=== GET ITEM TEXT: Found match using letter key "${letterKey}" ===`);
               return itemTextMap[letterKey];
            }
         }
         
         // If parent exists, indicate it's a sub-item
         if (itemTextMap[parentNumber]) {
            console.log(`=== GET ITEM TEXT: Found parent "${parentNumber}", returning sub-item indicator ===`);
            return `${itemTextMap[parentNumber]} (sub-item ${numericSuffix})`;
         }
      }
      
      // Try partial matches for items that might have different formatting
      const parts = itemNumber.split('.');
      if (parts.length >= 3) {
         const baseNumber = parts.slice(0, 3).join('.');
         if (itemTextMap[baseNumber]) {
            console.log(`=== GET ITEM TEXT: Found partial match for "${itemNumber}" using base "${baseNumber}" ===`, itemTextMap[baseNumber].substring(0, 50));
            return itemTextMap[baseNumber];
         }
      }
      
      console.log(`=== GET ITEM TEXT: No match found for "${itemNumber}" ===`);
      return null;
   };

   // Fetch submissions from API
   const fetchSubmissions = useCallback(async () => {
      try {
         setLoading(true);
         const response = await api.get('/api/client/annex-a-submissions-list', {
            params: {
               status: activeStatus,
               sortBy: sortOrder,
               limit: perPage,
               ...(selectedAirport ? { airport_id: selectedAirport } : {}),
            },
         });

         if (response.data && response.data.data) {
            setSubmissions(response.data.data);
            setFilteredSubmissions(response.data.data);
            if (response.data.counts) {
               setStatusCounts(response.data.counts);
            }
         }
         try {
            const pendingRes = await api.get(
              "/api/client/custom-clauses/pending-submissions",
            );
            setPendingClauseSubmissionIds(pendingRes.data?.data || []);
         } catch (pendingErr) {
            console.warn("pending custom clauses list failed:", pendingErr);
         }
      } catch (error) {
         console.error('Error fetching submissions:', error);
         setSubmissions([]);
         setFilteredSubmissions([]);
      } finally {
         setLoading(false);
      }
   }, [activeStatus, sortOrder, perPage, selectedAirport]);

   useEffect(() => {
      fetchSubmissions();
   }, [fetchSubmissions]);

   useEffect(() => {
      let cancelled = false;
      fetchCatalogAirports()
         .then((rows) => {
            if (!cancelled) setAirports(Array.isArray(rows) ? rows : []);
         })
         .catch(() => {
            if (!cancelled) setAirports([]);
         });
      return () => {
         cancelled = true;
      };
   }, []);

   useEffect(() => {
      const params = new URLSearchParams(location.search);
      const status = params.get("status");
      const allowed = ["Pending", "In Progress", "Completed", "Suspended", "Cancelled", "Expired"];
      if (status && allowed.includes(status)) {
         setActiveStatus(status);
      }
   }, [location.search]);

   // Filter submissions by search
   useEffect(() => {
      if (!searchValue) {
         setFilteredSubmissions(submissions);
         return;
      }

      const filtered = submissions.filter((submission) => {
         const searchLower = searchValue.toLowerCase();
         return (
            submission.client_name?.toLowerCase().includes(searchLower) ||
            submission.contact_name?.toLowerCase().includes(searchLower) ||
            submission.contact_email?.toLowerCase().includes(searchLower) ||
            submission.contact_phone?.toLowerCase().includes(searchLower) ||
            submission.service_type?.toLowerCase().includes(searchLower)
         );
      });
      setFilteredSubmissions(filtered);
   }, [searchValue, submissions]);

   // Format date from YYYY-MM-DD to DD/MM/YYYY
   const formatDate = (dateString) => {
      if (!dateString) return 'N/A';
      const date = new Date(dateString);
      const day = String(date.getDate()).padStart(2, '0');
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const year = date.getFullYear();
      return `${day}/${month}/${year}`;
   };

   // Format date and time for submission timestamps (DD/MM/YYYY, HH:MM)
   const formatDateTime = (dateString) => {
      if (!dateString) return 'N/A';
      const date = new Date(dateString);
      const day = String(date.getDate()).padStart(2, '0');
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const year = date.getFullYear();
      const hours = String(date.getHours()).padStart(2, '0');
      const minutes = String(date.getMinutes()).padStart(2, '0');
      return `${day}/${month}/${year}, ${hours}:${minutes}`;
   };

   // Build one-line summary of Add New SGHA form_details for table column (same as client)
   const getSghaDetailsSummary = (submission) => {
      const fd = submission?.form_details;
      if (!fd || typeof fd !== 'object') return '—';
      const parts = [];
      if (fd.company_name) parts.push(fd.company_name);
      if (fd.contact_person) parts.push(`Contact: ${fd.contact_person}`);
      if (fd.applicable_for) parts.push(fd.applicable_for);
      const services = [];
      if (fd.ramp) services.push('Ramp');
      if (fd.comp) services.push('COMP');
      if (fd.cargo) services.push('Cargo');
      if (services.length) parts.push(services.join(', '));
      if (fd.rate) parts.push(`Rate: ${fd.rate}`);
      return parts.length ? parts.join(' · ') : '—';
   };

   // Map statuses to badge colors
   const statusColors = {
      Cancelled: "bg-info text-white",
      Suspended: "bg-danger text-white",
      Completed: "bg-success text-white",
      Expired: "bg-danger text-white",
      Pending: "bg-warning text-dark",
      'In Progress': "bg-primary text-white",
   };

   const handleStatusUpdate = async () => {
      if (!selectedSubmission || !selectedStatus) return;

      // Debug: log state when Update is clicked so you can validate why validation runs or is skipped
      console.log('[Status Update] Update clicked', {
         submission_id: selectedSubmission.submission_id,
         selectedStatus: selectedStatus?.code,
         dialogTemplateVariables,
         dialogTemplateVariablesLength: dialogTemplateVariables.length,
         dialogVariables,
         hasCompanyPricingSection: dialogTemplateVariables.length > 0,
      });

      // Client-side validation: Company's Pricing vars must not be empty or "na"
      if (dialogTemplateVariables.length > 0) {
         const emptyOrNa = dialogTemplateVariables.filter((varName) => {
            const val = (dialogVariables[varName] ?? '').toString().trim().toLowerCase();
            return !val || val === 'na' || val === 'n/a';
         });
         console.log('[Status Update] Company\'s Pricing validation', {
            emptyOrNa,
            wouldBlock: emptyOrNa.length > 0,
         });
         if (emptyOrNa.length > 0) {
            const labels = emptyOrNa.map((v) => v.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())).join(', ');
            showWarn(`Please enter valid values for Company's Pricing: ${labels}. They cannot be empty or "na".`);
            return;
         }
      } else {
         console.log('[Status Update] Skipping Company\'s Pricing validation (no template variables)');
      }

      const pendingClauses = (dialogCustomClauses || []).filter(
         (c) => c.status === "pending",
      );
      if (selectedStatus.code === "Completed" && pendingClauses.length > 0) {
         showWarn(
            `Decide all custom clauses first (${pendingClauses.length} still pending).`,
         );
         return;
      }

      try {
         // Format dates for API (YYYY-MM-DD format)
         const formatDateForAPI = (date) => {
            if (!date) return null;
            const d = new Date(date);
            const year = d.getFullYear();
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${year}-${month}-${day}`;
         };

         // Update status and effective dates
         await api.put(`/api/client/annex-a-submissions/${selectedSubmission.submission_id}/status`, {
            status: selectedStatus.code,
            effective_from: formatDateForAPI(effectiveStartDate),
            effective_to: formatDateForAPI(effectiveEndDate)
         });
         
         // Update variables if there are template variables
         // Send all variables (including empty ones) so they can be saved
         if (dialogTemplateVariables.length > 0) {
            // Build variables object with all template variables
            const variablesToUpdate = {};
            dialogTemplateVariables.forEach(varName => {
               // Use the value from dialogVariables if set, otherwise use empty string
               variablesToUpdate[varName] = dialogVariables[varName] || '';
            });
            
            console.log('Updating variables:', variablesToUpdate);
            
            await api.put(
               `/api/client/annex-a-submissions/${selectedSubmission.submission_id}/variables`,
               { variables: variablesToUpdate }
            );
            setSubmissionVariables((prev) => ({
               ...prev,
               [selectedSubmission.submission_id]: {
                  ...(prev[selectedSubmission.submission_id] || {}),
                  ...variablesToUpdate,
               },
            }));
         }
         
         // Close dialog
         closeDialog();
         const newStatus = selectedStatus.code;
         
         // If the updated submission's new status is different from current active status,
         // switch to that tab and refresh data
         if (newStatus !== activeStatus) {
            setActiveStatus(newStatus);
            setSearchValue(''); // Clear search when switching tabs
         } else {
            // If staying on same tab, just refresh the data
            await fetchSubmissions();
         }
      } catch (error) {
         console.error('Error updating status/variables:', error);
         console.error('Error details:', error.response?.data || error.message);
         // Show error message to user
         showError('Failed to update. Please try again.');
      }
   };

   if (loading) {
      return <div className='loderDiv'><GifLoder /></div>;
   }

   // Render table content for a specific status
   const renderTableContent = () => (
      <Card className='border-0 shadow-0 p-0'>
         <Card.Header className='border-0 shadow-0 pt-3 bg-white'>
            <div className="page-toolbar page-toolbar--between filterDiv mb-0">
               <Button
                  type="button"
                  size="small"
                  icon="pi pi-filter"
                  outlined={!filterPendingClauses}
                  severity={filterPendingClauses ? "warning" : "secondary"}
                  label="Custom clauses to review"
                  onClick={() => setFilterPendingClauses((v) => !v)}
               />
               <div className="page-toolbar__group">
               <span className="page-toolbar__label">Sort by</span>
               <Form.Select
                  aria-label="Sort Order"
                  style={{ width: '100px' }}
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
               >
                  <option value="ASC">ASC</option>
                  <option value="DESC">DESC</option>
               </Form.Select>
               <Form.Select
                  aria-label="Limit"
                  style={{ width: '100px' }}
                  value={perPage}
                  onChange={(e) => setPerPage(Number(e.target.value))}
               >
                  <option value={15}>15</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
               </Form.Select>
               <Form.Select
                  aria-label="Filter by airport"
                  style={{ width: '220px' }}
                  value={selectedAirport}
                  onChange={(e) => setSelectedAirport(e.target.value)}
               >
                  <option value="">All airports</option>
                  {airports.map((airport) => (
                     <option key={airport.airport_id} value={airport.airport_id}>
                        {formatAirportFilterLabel(airport)}
                     </option>
                  ))}
               </Form.Select>
               <IconField iconPosition="left">
                  <InputIcon className="pi pi-search" />
                  <InputText
                     placeholder="Search"
                     value={searchValue}
                     onChange={(e) => setSearchValue(e.target.value)}
                  />
               </IconField>
               </div>
            </div>
         </Card.Header>
         <Card.Body>
            <div className="submission-inbox-table-wrap">
            <Table bordered className="submission-inbox-table">
               <thead>
                  <tr>
                     <th className="col-expand"></th>
                     <th className="col-client">Client Name</th>
                     <th className="col-contact">Contact Name</th>
                     <th className="col-sgha">SGHA Details</th>
                     <th className="col-date">Effective To</th>
                     <th className="col-date">Effective From</th>
                     <th className="col-service">Service Type</th>
                     <th className="col-price">Price</th>
                     <th className="col-submitted">Submission Time</th>
                     <th className="col-clauses">Custom clauses</th>
                     <th className="col-actions">Status/Actions</th>
                  </tr>
               </thead>
               <tbody>
                  {filteredSubmissions.length === 0 ? (
                     <tr>
                        <td colSpan="11" className="text-center py-4">
                           No submissions found
                        </td>
                     </tr>
                  ) : (
                     (filterPendingClauses
                        ? filteredSubmissions.filter((s) =>
                             pendingClauseSubmissionIds.some(
                               (id) => String(id) === String(s.submission_id),
                             ),
                          )
                        : filteredSubmissions
                     ).map((submission) => (
                        <React.Fragment key={submission.submission_id}>
                           <tr>
                              <td className="col-expand" data-label="">
                                 <Button
                                    icon={expandedRow === submission.submission_id ? "pi pi-minus-circle" : "pi pi-plus-circle"}
                                    className="p-0 py-2"
                                    text
                                    severity="danger"
                                    onClick={() => toggleRow(submission.submission_id)}
                                 />
                              </td>
                              <td className="col-client" data-label="Client Name">
                                 <div className="client-cell">
                                    <Avatar
                                       className="client-cell__avatar"
                                       style={{ backgroundColor: 'rgb(197 197 197 / 27%)', color: 'rgb(146 74 151)', width: '31px', height: '31px' }}
                                       shape="circle"
                                    >
                                       <MdFlight />
                                    </Avatar>
                                    <span className="client-cell__name">
                                       <b>{submission.client_name}</b>
                                    </span>
                                 </div>
                              </td>
                              <td className="col-contact" data-label="Contact Name">
                                 <div className="contact-cell">
                                    {submission.contact_name}
                                    <small>E: {submission.contact_email}</small>
                                    <small>M: {submission.contact_phone}</small>
                                 </div>
                              </td>
                              <td className="col-sgha" data-label="SGHA Details">
                                 <small className="text-muted" style={{ fontSize: '12px', lineHeight: 1.3 }} title={getSghaDetailsSummary(submission)}>
                                    {getSghaDetailsSummary(submission)}
                                 </small>
                              </td>
                              <td className="col-date" data-label="Effective To">{formatDate(submission.effective_to)}</td>
                              <td className="col-date" data-label="Effective From">{formatDate(submission.effective_from)}</td>
                              <td className="col-service" data-label="Service Type">{submission.service_type}</td>
                              <td className="col-price" data-label="Price">INR -</td>
                              <td className="col-submitted small" data-label="Submission Time">
                                 <span className="d-block">{formatDateTime(submission.submission_timestamp)}</span>
                                 {submission.last_employee_edit_at && (
                                    <span className="d-block mt-1 text-muted">Employee: {formatDateTime(submission.last_employee_edit_at)}</span>
                                 )}
                              </td>
                              <td className="col-clauses small" data-label="Custom clauses">
                                 {pendingClauseSubmissionIds.some(
                                   (id) =>
                                     String(id) === String(submission.submission_id),
                                 )
                                   ? "Custom clauses to review"
                                   : "—"}
                              </td>
                              <td className="col-actions" data-label="Status/Actions">
                                 <div className="actions-cell">
                                    <Badge className={statusColors[submission.status] || "bg-secondary text-white"} style={{ border: "none", height: '17px', flexShrink: 0 }}>
                                       {submission.status}
                                    </Badge>
                                    <div className="actions-cell__buttons">
                                       {role !== 'Client' && (
                                          <>
                                             <Button
                                                icon="pi pi-pencil"
                                                className="p-0"
                                                text
                                                severity="danger"
                                                style={{ fontSize: '10px', width: '28px' }}
                                                tooltip="Update status"
                                                tooltipOptions={{ position: 'top' }}
                                                onClick={() => {
                                                   setSelectedSubmission(submission);
                                                   setVisible(true);
                                                }}
                                             />
                                             <Button
                                                icon="pi pi-file-edit"
                                                className="p-0"
                                                text
                                                severity="secondary"
                                                style={{ fontSize: '10px', width: '28px' }}
                                                tooltip="Edit agreement"
                                                tooltipOptions={{ position: 'top' }}
                                                onClick={() => openEditDialog(submission)}
                                             />
                                             <Button
                                                icon="pi pi-history"
                                                className="p-0"
                                                text
                                                severity="secondary"
                                                style={{ fontSize: '10px', width: '28px', flexShrink: 0 }}
                                                tooltip="Edit history"
                                                tooltipOptions={{ position: 'top', hideDelay: 0, showDelay: 200 }}
                                                onClick={() => openHistoryDialog(submission)}
                                             />
                                          </>
                                       )}
                                       <Button
                                          icon="pi pi-eye"
                                          className="p-0"
                                          text
                                          severity="help"
                                          style={{ fontSize: '10px', width: '28px' }}
                                          tooltip="Preview PDF"
                                          tooltipOptions={{ position: 'top' }}
                                          onClick={async () => {
                                             try {
                                                await generateSubmissionPDF(submission, itemTextMap, sectionTitles, { openInNewTab: true });
                                             } catch (error) {
                                                console.error('Error generating PDF:', error);
                                                showError('Failed to generate PDF. Please try again.');
                                             }
                                          }}
                                       />
                                       <Button
                                          icon="pi pi-file-pdf"
                                          className="p-0"
                                          text
                                          severity="success"
                                          style={{ fontSize: '10px', width: '28px' }}
                                          tooltip="Download PDF"
                                          tooltipOptions={{ position: 'top' }}
                                          onClick={async () => {
                                             try {
                                                await generateSubmissionPDF(submission, itemTextMap, sectionTitles, { openInNewTab: false });
                                             } catch (error) {
                                                console.error('Error generating PDF:', error);
                                                showError('Failed to generate PDF. Please try again.');
                                             }
                                          }}
                                       />
                                       <Button
                                          icon="pi pi-comments"
                                          className="p-0"
                                          text
                                          severity="info"
                                          style={{ fontSize: '10px', width: '28px' }}
                                          tooltip="Comments"
                                          tooltipOptions={{ position: 'top' }}
                                          onClick={() => openCommentDialog(submission)}
                                       />
                                    </div>
                                 </div>
                              </td>
                           </tr>

                           {expandedRow === submission.submission_id && (
                              <tr>
                                 <td colSpan="10" style={{ background: "#f3ebf43d" }}>
                                    <div className="p-3">
                                       {/* Service Type Name */}
                                       {submission.checkbox_selections?.serviceTypes && (
                                          <h6 className="mb-3">
                                             {submission.checkbox_selections.serviceTypes.comp && 'COMP'}
                                             {submission.checkbox_selections.serviceTypes.ramp && 'Ramp'}
                                             {submission.checkbox_selections.serviceTypes.cargo && 'Cargo'}
                                          </h6>
                                       )}
                                       
                                       {/* Scrollable container for sections */}
                                       <div style={{ overflowX: 'auto', overflowY: 'visible', width: '100%' }}>
                                          <div style={{ display: 'flex', minWidth: 'max-content', gap: '15px' }}>
                                             {/* SGHA Details (Add New SGHA form data) - same as client */}
                                             {submission.form_details && typeof submission.form_details === 'object' && (
                                                <div style={{ minWidth: '260px', maxWidth: '260px', flexShrink: 0 }}>
                                                   <div className="border rounded p-3" style={{ height: '100%', minHeight: '300px' }}>
                                                      <h6 className="mb-3 fw-bold">SGHA Details</h6>
                                                      <div className="adsbody small">
                                                         <ul className="list-unstyled mb-0">
                                                            {submission.form_details.company_name && <li className="mb-1"><strong>Company:</strong> {submission.form_details.company_name}</li>}
                                                            {submission.form_details.contact_person && <li className="mb-1"><strong>Contact:</strong> {submission.form_details.contact_person}</li>}
                                                            {submission.form_details.email && <li className="mb-1"><strong>Email:</strong> {submission.form_details.email}</li>}
                                                            {submission.form_details.phone_number && <li className="mb-1"><strong>Phone:</strong> {submission.form_details.phone_number}</li>}
                                                            {(submission.form_details.address_line_1 || submission.form_details.city) && (
                                                               <li className="mb-1"><strong>Address:</strong> {[submission.form_details.address_line_1, submission.form_details.address_line_2, submission.form_details.city, submission.form_details.post_code, submission.form_details.state, submission.form_details.country].filter(Boolean).join(', ')}</li>
                                                            )}
                                                            {(submission.form_details.pan_card_no || submission.form_details.gstn) && (
                                                               <li className="mb-1"><strong>PAN:</strong> {submission.form_details.pan_card_no || '—'} <strong>GSTN:</strong> {submission.form_details.gstn || '—'}</li>
                                                            )}
                                                            {(submission.form_details.schedule || submission.form_details.nonschedule) && (
                                                               <li className="mb-1"><strong>Flight type:</strong> {[submission.form_details.schedule && 'Schedule', submission.form_details.nonschedule && 'Non Schedule'].filter(Boolean).join(', ')}</li>
                                                            )}
                                                            {(submission.form_details.ramp || submission.form_details.comp || submission.form_details.cargo) && (
                                                               <li className="mb-1"><strong>Services:</strong> {[submission.form_details.ramp && 'Ramp', submission.form_details.comp && 'COMP', submission.form_details.cargo && 'Cargo'].filter(Boolean).join(', ')}</li>
                                                            )}
                                                            {submission.form_details.applicable_for && <li className="mb-1"><strong>Applicable for:</strong> {submission.form_details.applicable_for}</li>}
                                                            {submission.form_details.rate && <li className="mb-1"><strong>Rate:</strong> {submission.form_details.rate}</li>}
                                                            {submission.form_details.template_year && <li className="mb-1"><strong>Template year:</strong> {submission.form_details.template_year}</li>}
                                                            {formatFormDetailsAircraft(submission.form_details).map((line, i) => (
                                                               <li className="mb-1" key={`ac-${i}`}><strong>Aircraft:</strong> {line}</li>
                                                            ))}
                                                            {submission.form_details.other_details && <li className="mb-1"><strong>Other:</strong> {submission.form_details.other_details}</li>}
                                                         </ul>
                                                      </div>
                                                   </div>
                                                </div>
                                             )}
                                             {/* Submission Info Column */}
                                             <div style={{ minWidth: '250px', maxWidth: '250px', flexShrink: 0 }}>
                                                <div className="border rounded p-3" style={{ height: '100%', minHeight: '300px' }}>
                                                   <h6 className="mb-3 fw-bold">Submission Info</h6>
                                          <div className="commentbody">
                                             <ul>
                                                <li>
                                                   <span className="d-block">Agreement Year: {submission.agreement_year}</span>
                                                   <span className="d-block mt-1">Submitted (Client): {formatDateTime(submission.submission_timestamp)}</span>
                                                   {submission.last_employee_edit_at && (
                                                      <span className="d-block mt-1">Last edited (Employee): {formatDateTime(submission.last_employee_edit_at)}</span>
                                                   )}
                                                   <span className="d-block mt-1"><small>Last Updated: {formatDateTime(submission.updated_at)}</small></span>
                                                </li>
                                             </ul>
                                          </div>
                                                </div>
                                             </div>
                                             
                                             {/* Company's Pricing Column */}
                                             {templateVariables[submission.submission_id]?.length > 0 && (
                                                <div style={{ minWidth: '300px', maxWidth: '300px', flexShrink: 0 }}>
                                                   <div className="border rounded p-3" style={{ height: '100%', minHeight: '300px' }}>
                                                      <h6 className="mb-3 fw-bold">Company's Pricing</h6>
                                                      {loadingVariables[submission.submission_id] ? (
                                                         <div className="text-center p-3">
                                                            <i className="pi pi-spin pi-spinner me-2"></i>
                                                            Loading company's pricing...
                                                         </div>
                                                      ) : (
                                                         <div className="adsbody">
                                                            <ul className="list-unstyled mb-0">
                                                               {templateVariables[submission.submission_id].map((varName) => {
                                                                  const varValue = submissionVariables[submission.submission_id]?.[varName] || '';
                                                                  
                                                                  return (
                                                                     <li key={varName} className="mb-2">
                                                                        <div className="d-flex flex-column gap-1">
                                                                           <label className="small fw-semibold">{varName.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}:</label>
                                                                           <span className="small">{typeof varValue === 'object' ? JSON.stringify(varValue) : String(varValue || 'N/A')}</span>
                                                                        </div>
                                                                     </li>
                                                                  );
                                                               })}
                                                            </ul>
                                                         </div>
                                                      )}
                                                   </div>
                                                </div>
                                             )}
                                             
                                             {/* Status Column */}
                                             <div style={{ minWidth: '250px', maxWidth: '250px', flexShrink: 0 }}>
                                                <div className="border rounded p-3" style={{ height: '100%', minHeight: '300px' }}>
                                                   <h6 className="mb-3 fw-bold">Status</h6>
                                          <div className="adsbody">
                                             <ul>
                                                <li>
                                                   <p className="mb-0"><b>Current Status: {submission.status}</b></p>
                                                   <p className="mb-0 mt-2">
                                                      <small>Last Updated: {formatDateTime(submission.updated_at)}</small>
                                                   </p>
                                                </li>
                                             </ul>
                                          </div>
                                                </div>
                                             </div>
                                          </div>
                                       </div>
                                    </div>
                                 </td>
                              </tr>
                           )}
                        </React.Fragment>
                     ))
                  )}
               </tbody>
            </Table>
            </div>
         </Card.Body>
      </Card>
   );

   return (
      <>
         <EmployeePageHeader
            title="Submission inbox"
            subtitle="SGHAs clients have submitted, grouped by where they are in review."
            items={[{ label: "Submission inbox" }]}
         />
         
         <TabView className="mx-0" activeIndex={['Pending', 'In Progress', 'Completed', 'Suspended', 'Cancelled', 'Expired'].indexOf(activeStatus)} onTabChange={(e) => {
            const statuses = ['Pending', 'In Progress', 'Completed', 'Suspended', 'Cancelled', 'Expired'];
            setActiveStatus(statuses[e.index] || 'Pending');
            setSearchValue(''); // Clear search when switching tabs
         }}>
            <TabPanel
               header={
                  <span className="flex align-items-center gap-4">
                     Pending <Badge bg="warning">{statusCounts.Pending}</Badge>
                  </span>
               }
            >
               {renderTableContent()}
            </TabPanel>
            <TabPanel
               header={
                  <span className="flex align-items-center gap-4">
                     In Progress <Badge bg="primary">{statusCounts['In Progress']}</Badge>
                  </span>
               }
            >
               {renderTableContent()}
            </TabPanel>
            <TabPanel
               header={
                  <span className="flex align-items-center gap-4">
                     Completed <Badge bg="success">{statusCounts.Completed}</Badge>
                  </span>
               }
            >
               {renderTableContent()}
            </TabPanel>
            <TabPanel 
               header={
                  <span className="flex align-items-center gap-2">
                     Suspended <Badge bg="danger">{statusCounts.Suspended}</Badge>
                  </span>
               }
            >
               {renderTableContent()}
            </TabPanel>
            <TabPanel 
               header={
                  <span className="flex align-items-center gap-4">
                     Cancelled <Badge bg="info">{statusCounts.Cancelled}</Badge>
                  </span>
               }
            >
               {renderTableContent()}
            </TabPanel>
            <TabPanel 
               header={
                  <span className="flex align-items-center gap-4">
                     Expired <Badge bg="danger">{statusCounts.Expired}</Badge>
                  </span>
               }
            >
               {renderTableContent()}
            </TabPanel>
         </TabView>

         <Dialog
            visible={visible}
            style={{ width: "560px", maxHeight: "85vh" }}
            onHide={closeDialog}
            dismissableMask={true}
            closable={true}
            modal={true}
         >
            <h6>{selectedSubmission?.client_name || 'Update Status & Company\'s Pricing'}</h6>
            <hr />
            
            {/* Status Section */}
            <div className="mb-4">
               <label className="mb-2 d-block fw-semibold">Status</label>
               <Dropdown
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.value)}
                  options={statusOptions}
                  optionLabel="name"
                  placeholder="Select a Status"
                  className="w-100"
               />
            </div>

            {/* Effective Start Date */}
            <div className="mb-4">
               <label className="mb-2 d-block fw-semibold">Effective Start Date</label>
               <Calendar
                  value={effectiveStartDate}
                  onChange={(e) => setEffectiveStartDate(e.value)}
                  dateFormat="dd/mm/yy"
                  showOnFocus
                  className="w-100"
                  placeholder="Select effective start date"
               />
            </div>

            {/* Effective End Date */}
            <div className="mb-4">
               <label className="mb-2 d-block fw-semibold">Effective End Date</label>
               <Calendar
                  value={effectiveEndDate}
                  onChange={(e) => setEffectiveEndDate(e.value)}
                  dateFormat="dd/mm/yy"
                  showOnFocus
                  className="w-100"
                  placeholder="Select effective end date"
               />
            </div>

            {dialogCustomClauses.length > 0 && (
               <div className="mb-4">
                  <label className="mb-2 d-block fw-semibold">
                     Custom clauses proposed by the client
                  </label>
                  <div className="small text-muted mb-2">
                     {dialogCustomClauses.filter((c) => c.status === "approved").length} approved,{" "}
                     {dialogCustomClauses.filter((c) => c.status === "declined").length} declined,{" "}
                     {dialogCustomClauses.filter((c) => c.status === "pending").length} pending
                  </div>
                  <div style={{ maxHeight: 280, overflowY: "auto" }}>
                     {dialogCustomClauses.map((clause) => {
                        const draft = clauseDrafts[clause.clause_id] || {};
                        return (
                           <div
                              key={clause.clause_id}
                              className="border rounded p-2 mb-2"
                           >
                              <div className="fw-semibold">
                                 {clause.client_temp_code}:{" "}
                                 {clause.admin_title || clause.title}{" "}
                                 <Badge bg="secondary">{clause.part}</Badge>{" "}
                                 <Badge
                                    bg={
                                       clause.status === "approved"
                                          ? "success"
                                          : clause.status === "declined"
                                            ? "danger"
                                            : "warning"
                                    }
                                 >
                                    {clause.status}
                                 </Badge>
                              </div>
                              {clause.anchor_section_key ? (
                                 <div className="small text-muted">
                                    Section {clause.anchor_section_key}
                                 </div>
                              ) : null}
                              <div
                                 className="small mt-1 mb-2"
                                 style={{ whiteSpace: "pre-wrap" }}
                              >
                                 {clause.admin_body || clause.body}
                              </div>
                              {clause.status === "pending" && (
                                 <>
                                    <InputText
                                       className="w-100 mb-2"
                                       placeholder="Final number (e.g. 1.11)"
                                       value={draft.final_number || ""}
                                       onChange={(e) =>
                                          setClauseDrafts((prev) => ({
                                             ...prev,
                                             [clause.clause_id]: {
                                                ...prev[clause.clause_id],
                                                final_number: e.target.value,
                                             },
                                          }))
                                       }
                                    />
                                    <InputTextarea
                                       className="w-100 mb-2"
                                       rows={2}
                                       placeholder="Edited body (optional)"
                                       value={draft.admin_body || ""}
                                       onChange={(e) =>
                                          setClauseDrafts((prev) => ({
                                             ...prev,
                                             [clause.clause_id]: {
                                                ...prev[clause.clause_id],
                                                admin_body: e.target.value,
                                             },
                                          }))
                                       }
                                    />
                                    <InputTextarea
                                       className="w-100 mb-2"
                                       rows={2}
                                       placeholder="Decline reason (required to decline)"
                                       value={draft.decline_reason || ""}
                                       onChange={(e) =>
                                          setClauseDrafts((prev) => ({
                                             ...prev,
                                             [clause.clause_id]: {
                                                ...prev[clause.clause_id],
                                                decline_reason: e.target.value,
                                             },
                                          }))
                                       }
                                    />
                                    <div className="d-flex flex-wrap gap-2">
                                       <Button
                                          label="Approve"
                                          size="small"
                                          severity="success"
                                          onClick={async () => {
                                             try {
                                                await api.patch(
                                                   `/api/client/annex-a-submissions/${selectedSubmission.submission_id}/custom-clauses/${clause.clause_id}`,
                                                   {
                                                      status: "approved",
                                                      final_number: draft.final_number,
                                                      admin_body: draft.admin_body,
                                                      decided_by: userId,
                                                   },
                                                );
                                                const res = await api.get(
                                                   `/api/client/annex-a-submissions/${selectedSubmission.submission_id}/custom-clauses`,
                                                );
                                                setDialogCustomClauses(res.data?.data || []);
                                             } catch (err) {
                                                showError(
                                                   err?.response?.data?.message ||
                                                      "Approve failed",
                                                );
                                             }
                                          }}
                                       />
                                       <Button
                                          label="Decline"
                                          size="small"
                                          severity="danger"
                                          onClick={async () => {
                                             try {
                                                await api.patch(
                                                   `/api/client/annex-a-submissions/${selectedSubmission.submission_id}/custom-clauses/${clause.clause_id}`,
                                                   {
                                                      status: "declined",
                                                      decline_reason: draft.decline_reason,
                                                      decided_by: userId,
                                                   },
                                                );
                                                const res = await api.get(
                                                   `/api/client/annex-a-submissions/${selectedSubmission.submission_id}/custom-clauses`,
                                                );
                                                setDialogCustomClauses(res.data?.data || []);
                                             } catch (err) {
                                                showError(
                                                   err?.response?.data?.message ||
                                                      "Decline failed",
                                                );
                                             }
                                          }}
                                       />
                                    </div>
                                 </>
                              )}
                           </div>
                        );
                     })}
                  </div>
               </div>
            )}

            {/* Company's Pricing Section - Only show if variables exist or are loading */}
            {(loadingDialogVariables || dialogTemplateVariables.length > 0) && (
               <div className="mb-4">
                  <label className="mb-2 d-block fw-semibold">Company's Pricing</label>
                  {loadingDialogVariables ? (
                     <div className="text-center p-3">
                        <i className="pi pi-spin pi-spinner me-2"></i>
                        Loading company's pricing...
                     </div>
                  ) : (
                     <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
                        {dialogTemplateVariables.map((varName) => {
                           const varValue = dialogVariables[varName] || '';
                           
                           return (
                              <div key={varName} className="mb-3">
                                 <label className="small fw-semibold d-block mb-1">
                                    {varName.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}:
                                 </label>
                                 <InputText
                                    value={typeof varValue === 'object' ? JSON.stringify(varValue) : String(varValue || '')}
                                    onChange={(e) => {
                                       setDialogVariables(prev => ({
                                          ...prev,
                                          [varName]: e.target.value,
                                       }));
                                    }}
                                    className="w-100"
                                    placeholder="Enter value"
                                 />
                              </div>
                           );
                        })}
                     </div>
                  )}
               </div>
            )}

            <div className="d-flex justify-content-end gap-2 mt-3">
               <Button
                  label="Cancel"
                  icon="pi pi-times"
                  className="py-1"
                  severity="secondary"
                  onClick={closeDialog}
               />
               <Button
                  label="Update"
                  icon="pi pi-check"
                  className="py-1 text-white"
                  severity="warning"
                  onClick={handleStatusUpdate}
                  disabled={!selectedStatus}
               />
            </div>
         </Dialog>

         {/* Edit agreement Dialog - same format as createSGHATemplate (employee only) */}
         {role !== 'Client' && (
            <Dialog
               visible={editDialogVisible}
               style={{ width: '95vw', maxWidth: '1100px', maxHeight: '90vh' }}
               header={
                  <div className="d-flex align-items-center gap-2">
                     <i className="pi pi-file-edit" style={{ fontSize: '1.1rem', color: 'rgb(146 74 151)' }}></i>
                     <span>Edit agreement {editSubmission ? `- ${editSubmission.client_name}` : ''}</span>
                  </div>
               }
               onHide={() => {
                  setEditDialogVisible(false);
                  setEditSubmission(null);
                  setEditFields([]);
                  setEditNote('');
               }}
               className="p-fluid"
            >
               {editLoading ? (
                  <div className="text-center py-5">
                     <i className="pi pi-spin pi-spinner me-2"></i>
                     <span>Loading submission and template...</span>
                  </div>
               ) : (
                  <Row>
                     <Col md={9} lg={10}>
                        <TabView
                           className="mx-0"
                           activeIndex={['Main Agreement', 'Annex A', 'Annex B'].indexOf(editActiveDoc)}
                           onTabChange={(e) => {
                              const docs = ['Main Agreement', 'Annex A', 'Annex B'];
                              const nextDoc = docs[e.index] || 'Main Agreement';
                              const nextMap = { ...(editFieldsByDoc || {}) };
                              nextMap[editActiveDoc] = Array.isArray(editFields) ? editFields : [];
                              setEditFieldsByDoc(nextMap);
                              setEditActiveDoc(nextDoc);
                              setEditFields(Array.isArray(nextMap?.[nextDoc]) ? nextMap[nextDoc] : []);
                           }}
                        >
                           <TabPanel header="Main Agreement" />
                           <TabPanel header="Annex A" />
                           <TabPanel header="Annex B" />
                        </TabView>
                        <div style={{ maxHeight: 'calc(80vh - 120px)', overflowY: 'auto', overflowX: 'hidden' }}>
                           <Card className="mb-3 border-0">
                              <Card.Body>
                                 {editFields.length === 0 ? (
                                    <div className="text-center py-5">
                                       <i className="pi pi-inbox" style={{ fontSize: '3rem', color: '#bdbdbd' }}></i>
                                       <p className="mt-3 mb-0 text-muted">No template fields yet. Use the sidebar to add items or load from template.</p>
                                    </div>
                                 ) : (
                                    editFields.map((field, index) => {
                                       const isHeadingNo = field.type === 'heading_no' && index + 1 < editFields.length && (editFields[index + 1].type === 'heading' || editFields[index + 1].type === 'subheading');
                                       if (isHeadingNo) {
                                          const nextField = editFields[index + 1];
                                          return (
                                             <div key={field.id} className="mb-3">
                                                <div className="d-flex align-items-center justify-content-between mb-2">
                                                   <div className="d-flex gap-3 align-items-center">
                                                      <label className="fw-bold mb-0" style={{ minWidth: '100px' }}>{field.label}:</label>
                                                      <label className="fw-bold mb-0" style={{ flex: 1 }}>{nextField.label}:</label>
                                                   </div>
                                                   <Button icon="pi pi-times" severity="danger" className="p-0 border-0" text style={{ width: '30px', height: '30px', fontSize: '12px' }} onClick={() => { deleteEditField(field.id); deleteEditField(nextField.id); }} />
                                                </div>
                                                <div className="d-flex gap-2 align-items-center">
                                                   <div style={{ width: '150px', flexShrink: 0 }}><InputText value={field.value} disabled className="w-100" /></div>
                                                   <div style={{ flex: 1 }}>{renderEditField(nextField)}</div>
                                                </div>
                                             </div>
                                          );
                                       }
                                       const wasRendered = index > 0 && editFields[index - 1].type === 'heading_no' && (field.type === 'heading' || field.type === 'subheading');
                                       if (wasRendered) return null;
                                       return (
                                          <div key={field.id} className="mb-3">
                                             <label className="fw-bold w-100 mt-2 d-flex align-items-center justify-content-between">
                                                {field.label}
                                                <Button icon="pi pi-times" severity="danger" className="p-0 border-0" text style={{ width: '30px', height: '30px', fontSize: '12px' }} onClick={() => deleteEditField(field.id)} />
                                             </label>
                                             <div className="w-100">{renderEditField(field)}</div>
                                          </div>
                                       );
                                    })
                                 )}
                              </Card.Body>
                           </Card>
                        </div>
                     </Col>
                     <Col md={3} lg={2}>
                        <div className="sticky-top" style={{ top: '0px' }}>
                           <ul className="ItemList" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                              <li onClick={() => addEditField('heading', 'Heading')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><FaHeading className="me-2" />Heading</li>
                              <li onClick={() => addEditField('heading_no', 'Heading No.')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><MdFormatListNumbered className="me-2" />Heading No.</li>
                              <li onClick={() => addEditField('subheading', 'Subheading')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><MdSubtitles className="me-2" />Sub-heading</li>
                              <li onClick={() => addEditField('sub_child', 'Sub Child')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><MdOutlineSubdirectoryArrowRight className="me-2" />Sub-child</li>
                              <li onClick={() => addEditField('input', 'Input Box')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><AiOutlineEdit className="me-2" />Input Box</li>
                              <li onClick={() => addEditField('editor', 'Text Editor')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><AiOutlineForm className="me-2" />Text editor</li>
                              <li onClick={() => addEditField('textarea', 'Text Area')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><BiText className="me-2" />Text Area</li>
                              <li onClick={() => addEditField('table', 'Table Field')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><LuTable className="me-2" />Table</li>
                              <li onClick={() => addEditField('checkbox', 'Checkbox')} style={{ cursor: 'pointer', padding: '8px 12px', border: '1px solid #eee', borderRadius: '5px', marginBottom: '4px', fontSize: '13px', display: 'flex', alignItems: 'center' }}><MdCheckBox className="me-2" />Checkbox</li>
                           </ul>
                           <div className="mt-3">
                              <label className="fw-bold mb-1" style={{ fontSize: '13px' }}>Edit note (optional)</label>
                              <InputTextarea value={editNote} onChange={e => setEditNote(e.target.value)} rows={2} className="w-100" placeholder="Describe what you changed..." style={{ fontSize: '12px' }} />
                           </div>
                           <div className="mt-3">
                              <Button label="Cancel" severity="secondary" style={{ fontSize: '14px', borderRadius: '5px' }} className="py-1 w-100 d-block mb-2" outlined onClick={() => { setEditDialogVisible(false); setEditSubmission(null); setEditFields([]); setEditNote(''); initialEditFieldsRef.current = null; submissionHadTemplateFieldsRef.current = false; }} />
                              <Button label="Save Changes" icon="pi pi-check" severity="success" style={{ fontSize: '14px', borderRadius: '5px' }} className="py-1 w-100 d-block" onClick={handleSaveEdit} loading={editSaving} disabled={editSaving} />
                           </div>
                        </div>
                     </Col>
                  </Row>
               )}
            </Dialog>
         )}

         {/* Edit History Dialog - what was changed (employee) */}
         {role !== 'Client' && (
            <Dialog
               visible={historyDialogVisible}
               style={{ width: '600px', maxHeight: '85vh' }}
               header={
                  <div className="d-flex align-items-center gap-2">
                     <i className="pi pi-history" style={{ fontSize: '1.1rem', color: 'rgb(146 74 151)' }}></i>
                     <span>Edit History {historySubmission ? `- ${historySubmission.client_name}` : ''}</span>
                  </div>
               }
               onHide={() => { setHistoryDialogVisible(false); setHistorySubmission(null); setEditHistory([]); }}
            >
               {historyLoading ? (
                  <div className="text-center py-4">
                     <i className="pi pi-spin pi-spinner" style={{ fontSize: '1.5rem', color: '#808080' }}></i>
                     <p className="mt-2 mb-0" style={{ color: '#808080' }}>Loading edit history...</p>
                  </div>
               ) : editHistory.length === 0 ? (
                  <div className="text-center py-4">
                     <i className="pi pi-clock" style={{ fontSize: '2.5rem', color: '#bdbdbd' }}></i>
                     <p className="mt-2 mb-0" style={{ color: '#808080' }}>No edit history yet.</p>
                     <small className="text-muted">Changes will appear here when the agreement is edited.</small>
                  </div>
               ) : (
                  <div style={{ maxHeight: '65vh', overflowY: 'auto' }}>
                     {editHistory.map((item, idx) => (
                        <div key={item.edit_id} className="p-3 mb-3 rounded" style={{ border: '1px solid', borderColor: idx === 0 ? 'rgba(146, 74, 151, 0.3)' : '#e5e7eb', backgroundColor: idx === 0 ? '#f3f0ff' : '#fff' }}>
                           <div className="d-flex justify-content-between align-items-start mb-2">
                              <div className="d-flex align-items-center gap-2">
                                 <Avatar label={item.editor_name?.charAt(0)?.toUpperCase()} shape="circle" style={{ backgroundColor: item.editor_type === 'Client' ? '#ff9832' : 'rgb(146 74 151)', color: '#fff', width: '32px', height: '32px', minWidth: '32px', fontSize: '14px' }} />
                                 <div>
                                    <div style={{ fontSize: '13px', fontWeight: 600 }}>{item.editor_name} <Badge className="ms-2" style={{ fontSize: '10px', fontWeight: 500, backgroundColor: item.editor_type === 'Client' ? '#ff9832' : 'rgb(146 74 151)', color: '#fff', border: 'none' }}>{item.editor_type}</Badge></div>
                                    {item.edit_note && <p className="mb-0 mt-1" style={{ fontSize: '12px', color: '#6b7280', fontStyle: 'italic' }}>&quot;{item.edit_note}&quot;</p>}
                                 </div>
                              </div>
                              <div className="text-end">
                                 <div style={{ fontSize: '11px', color: '#808080' }}>{formatCommentTime(item.created_at)}</div>
                                 <Badge bg="light" text="dark" className="mt-1" style={{ fontSize: '10px', border: '1px solid #e5e7eb' }}>v{item.version}</Badge>
                              </div>
                           </div>
                           {renderChangesSummary(item.changes_summary)}
                        </div>
                     ))}
                  </div>
               )}
            </Dialog>
         )}

         {/* Comment Dialog */}
         <Dialog
            visible={commentVisible}
            style={{ width: 'min(560px, 96vw)', maxHeight: '85vh' }}
            header={
               <div className="d-flex align-items-center gap-2">
                  <i className="pi pi-comments" style={{ fontSize: '1.1rem', color: 'rgb(146 74 151)' }}></i>
                  <span>Comments {commentSubmission ? `- ${commentSubmission.client_name}` : ''}</span>
               </div>
            }
            onHide={() => {
               if (!commentVisible) return;
               setCommentVisible(false);
               setCommentSubmission(null);
               setHighlightCommentId(null);
            }}
            className="p-fluid"
         >
            <SubmissionCommentThread
               active={commentVisible}
               submissionId={commentSubmission?.submission_id}
               senderType={senderType}
               senderId={userId}
               senderName={username || 'Unknown'}
               highlightCommentId={highlightCommentId}
            />
         </Dialog>
         {messageDialog}
      </>
    )
}

export default AgreedServicesCharges