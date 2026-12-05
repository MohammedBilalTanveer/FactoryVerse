import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Field, Input, InlineError, Select } from '@/components/ui/primitives';
import { humanize } from '@/utils/format';
import { DOCUMENT_TYPES, EQUIPMENT_TYPES, knowledgeLibraryApi, type DocumentType, type KnowledgeDoc } from './api';

const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPT = '.pdf,.docx,.md,.markdown';

export function UploadDialog({ open, onClose, onUploaded }: { open: boolean; onClose: () => void; onUploaded: (d: KnowledgeDoc) => void }) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [sopCode, setSopCode] = useState('');
  const [version, setVersion] = useState('1.0');
  const [docType, setDocType] = useState<DocumentType>('MAINTENANCE_SOP');
  const [equipment, setEquipment] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [model, setModel] = useState('');
  const [language, setLanguage] = useState('en');
  const [clientError, setClientError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      knowledgeLibraryApi.upload(file as File, {
        ...(title.trim() && { title: title.trim() }),
        ...(sopCode.trim() && { sopCode: sopCode.trim() }),
        version: version.trim() || '1.0',
        documentType: docType,
        ...(equipment && { equipmentTypes: [equipment] }),
        ...(manufacturer.trim() && { manufacturer: manufacturer.trim() }),
        ...(model.trim() && { model: model.trim() }),
        language: language.trim() || 'en',
      }),
    onSuccess: (doc) => {
      void qc.invalidateQueries({ queryKey: ['knowledge'] });
      onUploaded(doc);
      onClose();
    },
  });

  function pick(f: File | null) {
    setClientError(null);
    if (f && f.size > MAX_BYTES) {
      setFile(null);
      setClientError('File is larger than 20 MB.');
      return;
    }
    if (f && !/\.(pdf|docx|md|markdown)$/i.test(f.name)) {
      setFile(null);
      setClientError('Only PDF, DOCX and Markdown files are accepted.');
      return;
    }
    setFile(f);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Upload knowledge document"
      description="The file is validated, stored and indexed in the background. It becomes searchable only after review and approval."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!file} loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Upload
          </Button>
        </>
      }
    >
      <form className="space-y-3" onSubmit={(e) => e.preventDefault()}>
        <Field label="File (PDF, DOCX or Markdown, up to 20 MB)" htmlFor="kd-file">
          <Input id="kd-file" type="file" accept={ACCEPT} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        </Field>
        {clientError && (
          <p role="alert" className="text-[13px] text-status-crit">
            {clientError}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Document code" htmlFor="kd-code" hint="Optional; generated if empty">
            <Input id="kd-code" value={sopCode} onChange={(e) => setSopCode(e.target.value)} placeholder="SOP-CNC-014" />
          </Field>
          <Field label="Version" htmlFor="kd-version">
            <Input id="kd-version" value={version} onChange={(e) => setVersion(e.target.value)} />
          </Field>
        </div>
        <Field label="Title" htmlFor="kd-title" hint="Defaults to the file name">
          <Input id="kd-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Document type" htmlFor="kd-type">
            <Select id="kd-type" value={docType} onChange={(e) => setDocType(e.target.value as DocumentType)}>
              {DOCUMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {humanize(t)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Equipment type" htmlFor="kd-eq">
            <Select id="kd-eq" value={equipment} onChange={(e) => setEquipment(e.target.value)}>
              <option value="">Any</option>
              {EQUIPMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {humanize(t)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Manufacturer" htmlFor="kd-mfr">
            <Input id="kd-mfr" value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} />
          </Field>
          <Field label="Model" htmlFor="kd-model">
            <Input id="kd-model" value={model} onChange={(e) => setModel(e.target.value)} />
          </Field>
          <Field label="Language" htmlFor="kd-lang" hint="BCP-47, e.g. en, kn, hi">
            <Input id="kd-lang" value={language} onChange={(e) => setLanguage(e.target.value)} />
          </Field>
        </div>
        {mutation.error && <InlineError error={mutation.error} />}
      </form>
    </Dialog>
  );
}
