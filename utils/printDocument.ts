import { MedicalDocument, Patient, User, PrescriptionItem, Anamnesis } from '../types';
import { formatCidChain } from '../data/cid10Data';
import { getCachedLogoUrl, getAbsoluteLocalLogoUrl, REMOTE_LOGO_URL } from './logoCache';

export const HEADER_LOGO_URL = "/assets/logo-genesis.png";

function getPrintImgFallbackAttr(): string {
  const localUrl = getAbsoluteLocalLogoUrl();
  return `onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${localUrl}';}else if(this.dataset.fb==='1'){this.dataset.fb='2';this.src='${REMOTE_LOGO_URL}';}else{this.style.display='none';}"`;
}

const PRINT_WAIT_IMAGES_SCRIPT = `
  <script>
    (function() {
      var printed = false;
      function triggerPrint() {
        if (printed) return;
        printed = true;
        try { window.focus(); } catch (e) {}
        try { window.print(); } catch (e) {}
      }
      function waitForImagesAndPrint() {
        var imgs = Array.prototype.slice.call(document.images || []);
        var pending = imgs.filter(function(img) { return !img.complete; });
        if (pending.length === 0) {
          triggerPrint();
          return;
        }
        var remaining = pending.length;
        function onDone() {
          remaining--;
          if (remaining <= 0) triggerPrint();
        }
        pending.forEach(function(img) {
          img.addEventListener('load', onDone, { once: true });
          img.addEventListener('error', onDone, { once: true });
        });
        setTimeout(triggerPrint, 1200);
      }
      if (document.readyState === 'complete') {
        waitForImagesAndPrint();
      } else {
        window.addEventListener('load', waitForImagesAndPrint);
        setTimeout(triggerPrint, 1500);
      }
    })();
  </script>
`;

function formatSoapHtmlForPrint(rawHtml?: string): string {
  if (!rawHtml || !rawHtml.trim()) {
    return '<p class="empty-note">Sem anotações registradas.</p>';
  }

  if (typeof document === 'undefined') {
    return rawHtml;
  }

  const root = document.createElement('div');
  root.innerHTML = rawHtml;

  const hasVisibleContent = (el: HTMLElement): boolean => {
    const text = (el.textContent || '').replace(/\u00a0/g, ' ').trim();
    if (text.length > 0) return true;
    return Boolean(el.querySelector('img, hr, table, ul, ol'));
  };

  // Split an element (potentially with nested inline tags) on <br> and '\n' into line fragments
  const splitNodeByLineBreaks = (node: Node): Node[][] => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      const parts = text.split(/\r?\n/);
      return parts.map(part => (part.length > 0 ? [document.createTextNode(part)] : []));
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return [[]];
    }

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'br') {
      return [[], []];
    }

    // Keep list, table, or void elements intact
    if (['ul', 'ol', 'table', 'img', 'hr'].includes(tag)) {
      return [[el.cloneNode(true)]];
    }

    // Inline or block container: recursively split children and re-wrap if inline
    const lines: Node[][] = [[]];
    Array.from(el.childNodes).forEach(child => {
      const childLines = splitNodeByLineBreaks(child);
      childLines.forEach((lineNodes, idx) => {
        if (idx > 0) {
          lines.push([]);
        }
        if (lineNodes.length > 0) {
          lines[lines.length - 1].push(...lineNodes);
        }
      });
    });

    const isBlock = ['div', 'p', 'section', 'article', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(tag);
    if (isBlock) {
      return lines;
    }

    // Inline tag (span, b, strong, i, em, u, font, etc.): wrap each non-empty line in a clone of the inline tag
    return lines.map(lineNodes => {
      if (lineNodes.length === 0) return [];
      const wrapper = el.cloneNode(false) as HTMLElement;
      lineNodes.forEach(n => wrapper.appendChild(n));
      return [wrapper];
    });
  };

  const output = document.createElement('div');
  let inlineBuffer: Node[] = [];

  const appendBlockOrSpacer = (nodes: Node[], sourceStyle?: string | null, sourceAlign?: string | null) => {
    const block = document.createElement('div');
    block.className = 'soap-p';
    if (sourceAlign) {
      block.style.textAlign = sourceAlign;
    } else if (sourceStyle && /text-align\s*:\s*([^;]+)/i.test(sourceStyle)) {
      const match = sourceStyle.match(/text-align\s*:\s*([^;]+)/i);
      if (match) block.style.textAlign = match[1].trim();
    }

    nodes.forEach(n => block.appendChild(n));

    if (hasVisibleContent(block)) {
      output.appendChild(block);
    } else {
      // Avoid stacking multiple consecutive empty spacers
      const lastChild = output.lastElementChild;
      if (lastChild && !lastChild.classList.contains('soap-spacer')) {
        const spacer = document.createElement('div');
        spacer.className = 'soap-spacer';
        output.appendChild(spacer);
      }
    }
  };

  const flushInlineBuffer = () => {
    if (inlineBuffer.length === 0) return;
    const temp = document.createElement('div');
    inlineBuffer.forEach(n => temp.appendChild(n));
    const lines = splitNodeByLineBreaks(temp);
    lines.forEach(lineNodes => appendBlockOrSpacer(lineNodes));
    inlineBuffer = [];
  };

  const processChildren = (parent: HTMLElement) => {
    Array.from(parent.childNodes).forEach(child => {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        const tag = el.tagName.toLowerCase();

        if (['ul', 'ol', 'table', 'hr'].includes(tag)) {
          flushInlineBuffer();
          output.appendChild(el.cloneNode(true));
          return;
        }

        if (['div', 'p', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(tag)) {
          flushInlineBuffer();
          // If it contains nested block tags, recurse; otherwise split by line breaks
          const hasNestedBlocks = Boolean(el.querySelector('div, p, ul, ol, table, blockquote, h1, h2, h3, h4, h5, h6'));
          if (hasNestedBlocks) {
            processChildren(el);
          } else {
            const styleAttr = el.getAttribute('style');
            const alignAttr = el.getAttribute('align');
            const lines = splitNodeByLineBreaks(el);
            lines.forEach(lineNodes => appendBlockOrSpacer(lineNodes, styleAttr, alignAttr));
          }
          return;
        }

        if (tag === 'br') {
          flushInlineBuffer();
          const lastChild = output.lastElementChild;
          if (lastChild && !lastChild.classList.contains('soap-spacer')) {
            const spacer = document.createElement('div');
            spacer.className = 'soap-spacer';
            output.appendChild(spacer);
          }
          return;
        }
      }

      inlineBuffer.push(child.cloneNode(true));
    });
    flushInlineBuffer();
  };

  processChildren(root);

  // Remove leading/trailing spacers
  while (output.firstElementChild?.classList.contains('soap-spacer')) {
    output.removeChild(output.firstElementChild);
  }
  while (output.lastElementChild?.classList.contains('soap-spacer')) {
    output.removeChild(output.lastElementChild);
  }

  return output.innerHTML || '<p class="empty-note">Sem anotações registradas.</p>';
}

export function printAnamnesisDocument(anamnesis: Anamnesis, patient: Patient): boolean {
  const printWindow = window.open('', '_blank', 'width=900,height=800');
  if (!printWindow) return false;

  const createdAt = anamnesis.created_at ? new Date(anamnesis.created_at) : new Date();
  const docDate = createdAt.toLocaleDateString('pt-BR');
  const docTime = createdAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const doctorName = anamnesis.doctor?.name || 'Médico Responsável';
  const doctorCrm = anamnesis.doctor?.crm ? `CRM: ${anamnesis.doctor.crm}` : '';

  const formatSafeDob = (dob?: string) => {
    if (!dob) return '';
    const parts = dob.split('T')[0].split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return new Date(dob).toLocaleDateString('pt-BR');
  };

  const calculateAge = (dob?: string) => {
    if (!dob) return '';
    const parts = dob.split('T')[0].split('-');
    const birthDate = parts.length === 3
      ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
      : new Date(dob);
    const diff = Date.now() - birthDate.getTime();
    const ageDate = new Date(diff);
    return Math.abs(ageDate.getUTCFullYear() - 1970) + ' anos';
  };

  const dobFormatted = formatSafeDob(patient.dob);
  const ageFormatted = calculateAge(patient.dob);

  const sHtml = formatSoapHtmlForPrint(anamnesis.soap?.s);
  const oHtml = formatSoapHtmlForPrint(anamnesis.soap?.o);
  const aHtml = formatSoapHtmlForPrint(anamnesis.soap?.a);
  const pHtml = formatSoapHtmlForPrint(anamnesis.soap?.p);
  const logoSrc = getCachedLogoUrl();
  const imgFallbackAttr = getPrintImgFallbackAttr();

  const html = `
    <!DOCTYPE html>
    <html lang="pt-BR">
    <head>
      <meta charset="UTF-8">
      <title>Consulta - ${patient.name}</title>
      <style>
        @page { size: A4; margin: 1cm 1.2cm; }
        * { box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
          margin: 0;
          padding: 0;
          color: #0f172a;
          background: #ffffff;
        }
        .page-container {
          max-width: 820px;
          margin: 0 auto;
        }
        .break-inside-avoid {
          break-inside: avoid;
          page-break-inside: avoid;
        }

        /* Cabeçalho compacto */
        .header-card {
          border: 1px solid #cbd5e1;
          border-radius: 10px;
          overflow: hidden;
          margin-bottom: 14px;
          break-inside: avoid;
          page-break-inside: avoid;
        }
        .header-top {
          display: flex;
          align-items: center;
          gap: 14px;
          padding: 9px 14px;
          background: #ffffff;
          border-bottom: 1px solid #e2e8f0;
        }
        .header-logo {
          height: 44px;
          width: auto;
          object-fit: contain;
          flex-shrink: 0;
        }
        .header-divider {
          width: 1px;
          height: 36px;
          background: #e2e8f0;
          flex-shrink: 0;
        }
        .patient-info {
          flex: 1;
          min-width: 0;
        }
        .patient-name-row {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 8px;
        }
        .patient-name {
          font-size: 13.5px;
          font-weight: 700;
          color: #0f172a;
          text-transform: uppercase;
          letter-spacing: -0.01em;
          margin: 0;
          line-height: 1.25;
        }
        .insurance-badge {
          font-size: 9.5px;
          font-weight: 600;
          color: #1e3a8a;
          background: #eff6ff;
          border: 1px solid #dbeafe;
          padding: 1px 8px;
          border-radius: 9999px;
          flex-shrink: 0;
        }
        .patient-meta {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 14px;
          margin-top: 4px;
          font-size: 10.5px;
          color: #475569;
        }
        .meta-label {
          color: #64748b;
          font-weight: 700;
          text-transform: uppercase;
          font-size: 9px;
          letter-spacing: 0.04em;
        }
        .meta-value {
          font-weight: 500;
          color: #1e293b;
        }
        .meta-mono {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-weight: 500;
          color: #1e293b;
        }
        .header-consult {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 4px 14px;
          padding: 6px 14px;
          background: #f8fafc;
          font-size: 10.5px;
          color: #334155;
        }
        .consult-left {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 8px;
        }
        .consult-tag {
          font-weight: 700;
          color: #1e3a8a;
          text-transform: uppercase;
          font-size: 10px;
          letter-spacing: 0.04em;
        }
        .dot {
          color: #cbd5e1;
        }
        .draft-badge {
          padding: 1px 6px;
          background: #fef3c7;
          color: #92400e;
          border-radius: 4px;
          font-size: 9px;
          font-weight: 700;
          text-transform: uppercase;
        }

        /* SOAP */
        .soap-sections {
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .soap-header {
          display: flex;
          align-items: center;
          gap: 6px;
          padding-bottom: 4px;
          margin-bottom: 6px;
          border-bottom: 1px solid #e2e8f0;
          break-after: avoid;
          page-break-after: avoid;
        }
        .soap-badge {
          width: 17px;
          height: 17px;
          border-radius: 4px;
          color: #ffffff;
          font-size: 10px;
          font-weight: 700;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .soap-title {
          font-size: 11.5px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.03em;
          margin: 0;
        }
        .soap-s .soap-header { border-bottom-color: #c7d2fe; }
        .soap-s .soap-badge { background: #312e81; }
        .soap-s .soap-title { color: #312e81; }

        .soap-o .soap-header { border-bottom-color: #a7f3d0; }
        .soap-o .soap-badge { background: #064e3b; }
        .soap-o .soap-title { color: #064e3b; }

        .soap-a .soap-header { border-bottom-color: #fde68a; }
        .soap-a .soap-badge { background: #78350f; }
        .soap-a .soap-title { color: #78350f; }

        .soap-p .soap-header { border-bottom-color: #e9d5ff; }
        .soap-p .soap-badge { background: #581c87; }
        .soap-p .soap-title { color: #581c87; }

        .soap-content {
          padding-left: 6px;
          font-size: 10.5px;
          line-height: 1.38;
          color: #334155;
          text-align: justify;
        }
        .soap-content * {
          font-size: 10.5px !important;
          line-height: 1.38 !important;
        }
        .soap-content .soap-p,
        .soap-content p,
        .soap-content li {
          break-inside: avoid;
          page-break-inside: avoid;
          orphans: 2;
          widows: 2;
          margin: 0 0 2.5px 0;
        }
        .soap-content .soap-spacer {
          height: 5px;
        }
        .soap-content ul {
          list-style-type: disc;
          padding-left: 16px;
          margin: 3px 0;
        }
        .soap-content ol {
          list-style-type: decimal;
          padding-left: 16px;
          margin: 3px 0;
        }
        .empty-note {
          color: #94a3b8;
          font-style: italic;
        }

        /* Carimbo e assinatura com margem-top generosa para carimbo real */
        .signature-section {
          margin-top: 76px;
          text-align: center;
          break-inside: avoid;
          page-break-inside: avoid;
        }
        .signature-line {
          display: inline-block;
          border-top: 1px solid #475569;
          padding-top: 5px;
          padding-left: 36px;
          padding-right: 36px;
          min-width: 260px;
        }
        .doctor-name {
          font-weight: 700;
          font-size: 11.5px;
          color: #0f172a;
          margin: 0;
        }
        .doctor-crm {
          font-size: 10px;
          color: #64748b;
          margin: 2px 0 0 0;
        }
        .print-timestamp {
          font-size: 9px;
          color: #94a3b8;
          font-style: italic;
          margin: 8px 0 0 0;
        }
      </style>
    </head>
    <body>
      <div class="page-container">

        <!-- Cabeçalho Compacto: Logotipo à esquerda + Dados do Paciente ao lado + Dados da Consulta logo abaixo -->
        <div class="header-card">
          <div class="header-top">
            <img src="${logoSrc}" ${imgFallbackAttr} alt="Logo" class="header-logo" />
            <div class="header-divider"></div>
            <div class="patient-info">
              <div class="patient-name-row">
                <h1 class="patient-name">${patient.name}</h1>
                ${patient.insurance_plan ? `<span class="insurance-badge">${patient.insurance_plan}</span>` : ''}
              </div>
              <div class="patient-meta">
                <span><strong class="meta-label">CPF:</strong> <span class="meta-mono">${patient.cpf || 'Não informado'}</span></span>
                ${dobFormatted ? `<span><strong class="meta-label">Nasc.:</strong> <span class="meta-value">${dobFormatted}</span></span>` : ''}
                ${ageFormatted ? `<span><strong class="meta-label">Idade:</strong> <span class="meta-value">${ageFormatted}</span></span>` : ''}
                ${patient.contact ? `<span><strong class="meta-label">Tel.:</strong> <span class="meta-value">${patient.contact}</span></span>` : ''}
              </div>
            </div>
          </div>

          <!-- Dados da consulta logo abaixo -->
          <div class="header-consult">
            <div class="consult-left">
              <span class="consult-tag">Consulta Clínica</span>
              <span class="dot">•</span>
              <span>Data: <strong>${docDate}</strong></span>
              <span class="dot">•</span>
              <span>Hora: <strong>${docTime}</strong></span>
              ${anamnesis.status === 'draft' ? '<span class="draft-badge">Rascunho</span>' : ''}
            </div>
            <div>
              <span>Médico(a): <strong>Dr(a). ${doctorName}</strong>${doctorCrm ? ` <span style="color:#64748b">(${doctorCrm})</span>` : ''}</span>
            </div>
          </div>
        </div>

        <!-- Conteúdo SOAP com quebra natural entre parágrafos -->
        <div class="soap-sections">
          <div class="soap-s">
            <div class="soap-header">
              <span class="soap-badge">S</span>
              <h3 class="soap-title">Subjetivo</h3>
            </div>
            <div class="soap-content">${sHtml}</div>
          </div>

          <div class="soap-o">
            <div class="soap-header">
              <span class="soap-badge">O</span>
              <h3 class="soap-title">Objetivo</h3>
            </div>
            <div class="soap-content">${oHtml}</div>
          </div>

          <div class="soap-a">
            <div class="soap-header">
              <span class="soap-badge">A</span>
              <h3 class="soap-title">Avaliação</h3>
            </div>
            <div class="soap-content">${aHtml}</div>
          </div>

          <div class="soap-p">
            <div class="soap-header">
              <span class="soap-badge">P</span>
              <h3 class="soap-title">Plano</h3>
            </div>
            <div class="soap-content">${pHtml}</div>
          </div>
        </div>

        <!-- Linha de carimbo / assinatura com espaço para carimbo real -->
        <div class="signature-section">
          <div class="signature-line">
            <p class="doctor-name">Dr(a). ${doctorName}</p>
            ${doctorCrm ? `<p class="doctor-crm">${doctorCrm}</p>` : ''}
          </div>
          <p class="print-timestamp">Impresso em ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.</p>
        </div>

      </div>

      ${PRINT_WAIT_IMAGES_SCRIPT}
    </body>
    </html>
  `;
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  return true;
}

export function printMedicalDocument(doc: MedicalDocument, patient: Patient, doctor: User) {
  const printWindow = window.open('', '_blank', 'width=900,height=800');
  if (!printWindow) return;

  const logoSrc = getCachedLogoUrl();
  const imgFallbackAttr = getPrintImgFallbackAttr();
  const docDate = new Date(doc.created_at || Date.now()).toLocaleDateString('pt-BR');
  
  const calculateAge = (dob?: string) => {
    if (!dob) return '';
    const diff = Date.now() - new Date(dob).getTime();
    const ageDate = new Date(diff);
    return Math.abs(ageDate.getUTCFullYear() - 1970) + ' anos';
  };

  const formatPatientAddress = (p: Patient) => {
    if (!p.address) return '__________________________________________________________________________';
    const a = p.address;
    if (typeof a === 'string') return a;
    const parts = [];
    if (a.street) parts.push(`${a.street}${a.number ? ', ' + a.number : ''}`);
    if (a.neighborhood) parts.push(a.neighborhood);
    if (a.city) parts.push(`${a.city}${a.state ? '-' + a.state : ''}`);
    if (a.cep) parts.push(`CEP: ${a.cep}`);
    return parts.join(' - ') || '__________________________________________________________________________';
  };

  if (doc.type === 'special_prescription') {
    // RECEITUÁRIO DE CONTROLE ESPECIAL (DUAS VIAS)
    const patientAddressStr = formatPatientAddress(patient);
    
    const itemsHtml = (doc.content.items || []).map((item, idx) => `
      <div style="margin-bottom: 18px; page-break-inside: avoid;">
        <div style="display: flex; justify-content: space-between; font-weight: bold; font-size: 14px; text-transform: uppercase; border-bottom: 1px dashed #cbd5e1; padding-bottom: 2px;">
          <span>${idx + 1}. ${item.medication}</span>
          <span>${item.quantity}</span>
        </div>
        <div style="font-size: 12px; margin-top: 4px; color: #334155; line-height: 1.4; padding-left: 10px;">
          ${item.usageMode ? `<b>${item.usageMode}:</b> ` : ''}${item.dosage}
        </div>
      </div>
    `).join('');

    const renderVia = (viaNum: 1 | 2) => `
      <div class="special-page" style="page-break-after: ${viaNum === 1 ? 'always' : 'avoid'}; min-height: 27cm; padding: 1.2cm 1.5cm; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between; background: white;">
        <div>
          <!-- Header Title -->
          <h1 style="text-align: center; font-size: 18px; font-weight: 800; font-family: sans-serif; text-transform: uppercase; margin: 0 0 16px 0; letter-spacing: 0.5px; color: #0f172a;">
            RECEITUÁRIO DE CONTROLE ESPECIAL
          </h1>

          <!-- Top Section: Emitente Box & Via Indicator -->
          <div style="display: flex; gap: 15px; margin-bottom: 20px; align-items: stretch;">
            <!-- Box Emitente -->
            <div style="flex: 1; border: 1.5px solid #1e293b; border-radius: 10px; padding: 10px 14px; text-align: center; background: #fff;">
              <div style="font-size: 10px; font-weight: bold; text-transform: uppercase; border-bottom: 1px solid #1e293b; padding-bottom: 3px; margin-bottom: 6px; letter-spacing: 0.5px; color: #0f172a;">
                IDENTIFICAÇÃO DO EMITENTE
              </div>
              <div style="font-size: 15px; font-weight: 800; color: #0f172a; margin-bottom: 2px;">
                Dr(a). ${doctor.name}
              </div>
              <div style="font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 6px;">
                Medicina | CRM ${doctor.crm || ''}
              </div>
              <div style="font-size: 10.5px; line-height: 1.35; color: #475569;">
                Av. José Veríssimo, 752 - Maurício de Nassau - Caruaru / PE<br/>
                Telefones: (81) 3727-7250 / 9 9642-0590
              </div>
            </div>

            <!-- Via Indicator -->
            <div style="width: 130px; display: flex; flex-direction: column; justify-content: center; gap: 8px;">
              <div style="border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; padding: 4px 0; text-align: center; ${viaNum === 1 ? 'background-color: #f1f5f9;' : 'opacity: 0.4;'}">
                <div style="font-size: 12px; font-weight: 800;">1ª VIA</div>
                <div style="font-size: 10px; font-weight: 700;">FARMÁCIA</div>
              </div>
              <div style="border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; padding: 4px 0; text-align: center; ${viaNum === 2 ? 'background-color: #f1f5f9;' : 'opacity: 0.4;'}">
                <div style="font-size: 12px; font-weight: 800;">2ª VIA</div>
                <div style="font-size: 10px; font-weight: 700;">PACIENTE</div>
              </div>
            </div>
          </div>

          <!-- Patient & Address Section -->
          <div style="font-size: 13px; line-height: 1.8; margin-bottom: 20px; color: #0f172a;">
            <div>
              <b>Paciente:</b> <span style="font-weight: 700; text-transform: uppercase; margin-left: 6px;">${patient.name}</span>
            </div>
            <div>
              <b>Endereço:</b> <span style="margin-left: 6px;">${patientAddressStr}</span>
            </div>
            <div style="margin-top: 10px; font-weight: bold; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px;">
              Prescrição:
            </div>
          </div>

          <!-- Prescription Body items -->
          <div style="min-height: 7cm; margin-bottom: 15px;">
            ${itemsHtml || '<div style="font-style: italic; color: #94a3b8;">Nenhum medicamento informado.</div>'}
          </div>
        </div>

        <div>
          <!-- City / Date & Doctor Signature Row -->
          <div style="display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 20px;">
            <div style="font-size: 12px; font-weight: 600; color: #334155;">
              Caruaru, ${docDate}
            </div>
            <div style="text-align: center; min-width: 280px;">
              <div style="border-top: 1px solid #0f172a; padding-top: 4px; font-size: 12px; font-weight: 700; color: #0f172a;">
                Carimbo e Assinatura do Médico
              </div>
            </div>
          </div>

          <!-- Bottom Boxes: Comprador & Fornecedor -->
          <div style="display: flex; gap: 12px; margin-top: 10px;">
            <!-- Box Comprador -->
            <div style="flex: 1; border: 1.5px solid #1e293b; border-radius: 10px; padding: 8px 12px; font-size: 10.5px; background: #fff;">
              <div style="font-weight: 800; text-align: center; text-transform: uppercase; border-bottom: 1px solid #1e293b; padding-bottom: 3px; margin-bottom: 6px; color: #0f172a;">
                IDENTIFICAÇÃO DO COMPRADOR
              </div>
              <div style="line-height: 1.95; color: #1e293b;">
                Nome: _____________________________________________<br/>
                Ident: ______________________ Órg. Emissor: _________<br/>
                Endereço: __________________________________________<br/>
                Cidade: ______________________ UF: _________________<br/>
                Telefone: ( &nbsp; &nbsp; ) ___________________________________
              </div>
            </div>

            <!-- Box Fornecedor -->
            <div style="flex: 1; border: 1.5px solid #1e293b; border-radius: 10px; padding: 8px 12px; font-size: 10.5px; display: flex; flex-direction: column; justify-content: space-between; background: #fff;">
              <div>
                <div style="font-weight: 800; text-align: center; text-transform: uppercase; border-bottom: 1px solid #1e293b; padding-bottom: 3px; margin-bottom: 6px; color: #0f172a;">
                  IDENTIFICAÇÃO DO FORNECEDOR
                </div>
              </div>
              <div style="margin-top: 35px; border-top: 1px dashed #94a3b8; padding-top: 4px; display: flex; justify-content: space-between; font-size: 9.5px; color: #334155;">
                <span>Assinatura do Farmacêutico</span>
                <span>Data: ____/____/________</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const html = `
      <!DOCTYPE html>
      <html lang="pt-BR">
      <head>
        <meta charset="UTF-8">
        <title>Receituário de Controle Especial - ${patient.name}</title>
        <style>
          @page { size: A4; margin: 0; }
          body { margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; background: white; -webkit-print-color-adjust: exact; }
        </style>
      </head>
      <body>
        ${renderVia(1)}
        ${renderVia(2)}
        <script>window.onload = () => window.print();</script>
      </body>
      </html>
    `;

    printWindow.document.write(html);
    printWindow.document.close();
    return;
  }

  let title = 'Documento Médico';
  let contentHtml = '';

  if (doc.type === 'prescription' && doc.content.items) {
    title = 'Receituário';
    const groupedItems: Record<string, PrescriptionItem[]> = {};
    doc.content.items.forEach(item => {
      const mode = item.usageMode || 'Uso Geral';
      if (!groupedItems[mode]) groupedItems[mode] = [];
      groupedItems[mode].push(item);
    });

    contentHtml = Object.entries(groupedItems).map(([mode, items]) => `
      <div style="margin-bottom: 25px; page-break-inside: avoid;">
        <div style="text-align: center; font-weight: bold; text-transform: uppercase; margin-bottom: 15px; font-size: 14px; text-decoration: underline; color: #1e3a8a;">
           ${mode}
        </div>
        <div class="space-y-4">
           ${items.map(item => `
              <div class="mb-6">
                 <div class="flex items-end text-lg font-bold uppercase text-slate-900">
                    <span style="flex-shrink: 0; padding-right: 5px;">${item.medication}</span>
                    <span style="flex-grow: 1; border-bottom: 2px dotted #94a3b8; margin: 0 5px; position: relative; top: -5px;"></span>
                    <span style="flex-shrink: 0; padding-left: 5px;">${item.quantity}</span>
                 </div>
                 <div class="text-sm pl-0 mt-2 text-slate-700 font-medium" style="line-height: 1.4;">${item.dosage}</div>
              </div>
           `).join('')}
        </div>
      </div>
    `).join('');

  } else if (doc.type === 'referral') {
    title = 'Encaminhamento';
    const rawBody = doc.content.text || '';
    const formattedBody = formatSoapHtmlForPrint(rawBody);
    contentHtml = `<div class="rich-doc-body">${formattedBody}</div>`;

  } else if (doc.type === 'report') {
    title = 'Laudo Médico';
    const rawBody = doc.content.text || '';
    const hasBodyText = rawBody.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').trim().length > 0;
    const formattedBody = hasBodyText ? formatSoapHtmlForPrint(rawBody) : '';
    const formattedCids =
      doc.content.cids && doc.content.cids.length > 0
        ? formatCidChain(doc.content.cids, doc.content.cidSeparators)
        : '';

    contentHtml = `
      <div>
        ${formattedBody ? `<div class="rich-doc-body">${formattedBody}</div>` : ''}
        ${
          formattedCids
            ? `
          <div style="margin-top: 24px; padding: 12px 16px; background-color: #f8fafc; border-left: 4px solid #1e3a8a; border-radius: 6px; page-break-inside: avoid;">
            <span style="display: block; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.06em; color: #1e3a8a; margin-bottom: 4px;">
              CID-10
            </span>
            <p style="font-size: 13.5px; font-weight: 600; color: #0f172a; line-height: 1.5; margin: 0;">
              ${formattedCids}
            </p>
          </div>
        `
            : ''
        }
      </div>
    `;

  } else if (doc.type === 'exam') {
    const isLab = doc.content.examCategory !== 'imagem';
    title = isLab ? 'Solicitação de Exames Laboratoriais' : 'Solicitação de Exame de Imagem';
    
    // Combine selectedExams and customExams split by comma
    const customList = (doc.content.customExams || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    const allExams = Array.from(new Set([...(doc.content.selectedExams || []), ...customList]));

    if (isLab) {
      // Laboratorial: Listed numerically, up to 3 columns dispostos
      contentHtml = `
        <div style="margin-bottom: 20px;">
          <h2 style="font-size: 16px; font-weight: bold; color: #1e3a8a; text-transform: uppercase; margin-bottom: 20px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px;">
            Solicitação de Exames Laboratoriais
          </h2>
          <div style="columns: 3; column-gap: 25px; word-break: break-word;">
            ${allExams.map((exam, idx) => `
              <div style="break-inside: avoid; margin-bottom: 12px; font-size: 13px; font-weight: 600; color: #1e293b; line-height: 1.4;">
                <span style="color: #1e3a8a; font-weight: bold; margin-right: 4px;">${idx + 1}.</span> ${exam}
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else {
      // Imagem: Each exam listed clearly with spacing/page-break-inside: avoid
      contentHtml = `
        <div style="margin-bottom: 20px;">
          <h2 style="font-size: 16px; font-weight: bold; color: #1e3a8a; text-transform: uppercase; margin-bottom: 20px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px;">
            Solicitação de Exame(s) de Imagem
          </h2>
          <div style="display: flex; flex-direction: column; gap: 16px;">
            ${allExams.map((exam, idx) => `
              <div style="padding: 14px 18px; background-color: #f8fafc; border-left: 4px solid #1e3a8a; border-radius: 6px; page-break-inside: avoid;">
                <div style="font-size: 15px; font-weight: 700; color: #0f172a; text-transform: uppercase;">
                  ${idx + 1}. ${exam}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }
  }

  const html = `
    <!DOCTYPE html>
    <html lang="pt-BR">
    <head>
      <meta charset="UTF-8">
      <title>${title} - ${patient.name}</title>
      <script src="https://cdn.tailwindcss.com"></script>
      <style>
         @page { size: A4; margin: 0; }
         body { margin: 0; padding: 0; font-family: 'Inter', sans-serif; -webkit-print-color-adjust: exact; background: white; }
         .watermark { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 60%; opacity: 0.10; z-index: 0; pointer-events: none; }
         .header-fixed { position: fixed; top: 0; left: 0; right: 0; height: 3.5cm; background: white; z-index: 10; padding: 1cm 2cm 0 2cm; display: flex; align-items: center; gap: 1.5rem; }
         .footer-fixed { position: fixed; bottom: 0; left: 0; right: 0; height: 2.5cm; background: white; z-index: 10; text-align: center; font-size: 10px; color: #1e3a8a; font-weight: bold; padding: 0.5cm 2cm 1cm 2cm; display: flex; flex-direction: column; justify-content: flex-end; }
         .content-wrap { padding-top: 4cm; padding-bottom: 3cm; padding-left: 2cm; padding-right: 2cm; position: relative; z-index: 5; display: flex; flex-direction: column; min-height: 25cm; }
         .signature-box { margin-top: auto; padding-top: 2cm; display: flex; justify-content: center; page-break-inside: avoid; }
         .rich-doc-body { font-size: 14px; line-height: 1.65; color: #1e293b; }
         .rich-doc-body .soap-p { margin: 0 0 4px 0; break-inside: avoid; page-break-inside: avoid; }
         .rich-doc-body .soap-spacer { height: 10px; }
         .rich-doc-body ul { list-style-type: disc; padding-left: 1.5rem; margin: 6px 0; }
         .rich-doc-body ol { list-style-type: decimal; padding-left: 1.5rem; margin: 6px 0; }
         .rich-doc-body li { margin-bottom: 3px; }
         .rich-doc-body b, .rich-doc-body strong { font-weight: 700; }
         .rich-doc-body i, .rich-doc-body em { font-style: italic; }
         .rich-doc-body u { text-decoration: underline; }
      </style>
    </head>
    <body>
      <img src="${logoSrc}" ${imgFallbackAttr} class="watermark" />
      <div class="header-fixed">
         <img src="${logoSrc}" ${imgFallbackAttr} class="h-20 w-auto object-contain" />
         <div>
            <h1 class="text-xl font-bold text-slate-900 uppercase tracking-widest">${title}</h1>
            <p class="text-sm text-slate-600">Paciente: <b class="text-slate-900 uppercase">${patient.name}</b></p>
            <p class="text-sm text-slate-600">Idade: ${calculateAge(patient.dob)} • Data: ${docDate}</p>
         </div>
      </div>
      <div class="footer-fixed">
         <p>Av. José Veríssimo, 752 - Maurício de Nassau</p>
         <p>Fones: (81) 3727-7250 | 9 9642-0590 (Recepção) | 9 9102-5771 (Autorização) | 9 7328-0845 (Financeiro)</p>
         <p>CEP 55.014-250 - Caruaru - PE</p>
      </div>
      <div class="content-wrap">
         <div>${contentHtml}</div>
         <div class="signature-box">
            <div class="text-center border-t border-slate-800 pt-2 px-12 min-w-[300px]">
               <p class="font-bold text-slate-900">Dr. ${doctor.name}</p>
               <p class="text-sm text-slate-600">CRM: ${doctor.crm || ''}</p>
            </div>
         </div>
      </div>
      ${PRINT_WAIT_IMAGES_SCRIPT}
    </body>
    </html>
  `;
  printWindow.document.write(html);
  printWindow.document.close();
}
