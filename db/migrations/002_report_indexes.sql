-- Optimisation for the compliance report (see LOADTEST.md).
CREATE INDEX memberships_employees ON memberships (company_id, user_id)
  WHERE left_at IS NULL AND role = 'employee';
CREATE INDEX acknowledgements_report ON acknowledgements (sop_id, version_no, user_id);
CREATE INDEX sops_report ON sops (company_id, first_published_at, id)
  WHERE deleted_at IS NULL AND archived_at IS NULL AND first_published_at IS NOT NULL;
