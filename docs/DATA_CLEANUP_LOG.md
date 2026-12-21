# Data Cleanup & Maintenance Changelog

Tracks manual database cleanups, retired legacy records, and test data removals.

---

## 2026-12-22 — Initial Legacy & Test Data Cleanup

**Database:** `Indothai_SGHADB`  
**Backup file (local, untracked):** `backend/backups/cleanup-2026-12-22.json`

### Removed
| Table | Rows deleted | Reason |
| --- | ---: | --- |
| `Client_Registration` | 1 | Smoke-test client `id=3` (`Walkup Smoke 1794856897249`) |
| `Template` | 6 | Sample/incomplete templates: `2025 / SAMPLE-IATA-SGHA-2` (3), `2025 / Vietnam` (2), `2023 / default` (1) |
| `ClientAnnexASubmission` | 77 | Old non-workflow (`workflow_status IS NULL`) abandoned/test rows (`Pending`, `In Progress`, `Suspended`, `Cancelled`, `Expired`) |
| `SubmissionVariables` | 97 | Child rows of the 77 deleted legacy submissions |
| `SubmissionEditHistory` | 29 | Child rows of the 77 deleted legacy submissions |
| `SubmissionComments` | 13 | Child rows of the 77 deleted legacy submissions |
| `CommentNotifications` | 4 | Child rows of the 77 deleted legacy submissions |
| `CommentSessions` | 2 | Child rows of the 77 deleted legacy submissions |
| `ClientAnnexBSubmission` | 7 | Legacy unused Annex B table |

### Kept intact
- **Clients:** `Malindo Airways SDN BHD` (`id=1`) and `Singapore Airlines` (`id=2`).
- **Active SGHA Applications (`workflow_status IS NOT NULL`):** all 7 rows untouched.
- **Legacy `Completed` submissions (`workflow_status IS NULL`):** 8 rows kept for historical reference (7 for Malindo, 1 for Singapore Airlines).
- **Default templates:** `2024`, `2025`, `2026`, and `2027` default templates untouched.
