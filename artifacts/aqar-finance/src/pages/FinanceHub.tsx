import { HubTabs, type HubTabDef } from '@/components/HubTabs';
import Payments from '@/pages/Payments';
import AhmedBusinessRevenues from '@/pages/AhmedBusinessRevenues';
import LoanObligations from '@/pages/LoanObligations';
import TransferReceipts from '@/pages/TransferReceipts';
import BankStatements from '@/pages/BankStatements';
import CostCenters from '@/pages/CostCenters';
import DuplicateReceipts from '@/pages/DuplicateReceipts';

const TC = '#1f1f1f';
const MUTED = '#888';

const TABS: HubTabDef[] = [
  { key: 'revenues', label: 'الإيرادات', labelEn: 'Revenues' },
  { key: 'business', label: 'إيرادات أعمال أحمد', labelEn: 'Business' },
  { key: 'loans', label: 'التزامات القروض', labelEn: 'Loans' },
  { key: 'transfers', label: 'إيصالات التحويل', labelEn: 'Transfers' },
  { key: 'duplicate-receipts', label: 'سجل المكررات', labelEn: 'Duplicates' },
  { key: 'bank-statements', label: 'كشوف الحسابات', labelEn: 'Bank Statements' },
  { key: 'cost-centers', label: 'مراكز التكلفة', labelEn: 'Cost Centers' },
];

export default function FinanceHub({ active = 'revenues' }: { active?: string }) {
  const validKeys = TABS.map((t) => t.key);
  const tab = validKeys.includes(active) ? active : 'revenues';

  return (
    <div dir="rtl" style={{ color: TC }}>
      <div style={{ marginBottom: 6 }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: TC, fontFamily: "'Cairo',sans-serif" }}>الإيرادات والمصروفات</h1>
        <p style={{ margin: '4px 0 0', fontSize: 13, color: MUTED, fontFamily: "'Cairo',sans-serif" }}>
          كل الحركات المالية: الإيرادات، المصروفات، الأعمال، القروض، التحويلات ومراكز التكلفة
        </p>
      </div>

      <HubTabs basePath="/finance" tabs={TABS} active={tab} />

      {tab === 'revenues' && <Payments />}
      {tab === 'business' && <AhmedBusinessRevenues />}
      {tab === 'loans' && <LoanObligations />}
      {tab === 'transfers' && <TransferReceipts />}
      {tab === 'duplicate-receipts' && <DuplicateReceipts />}
      {tab === 'bank-statements' && <BankStatements />}
      {tab === 'cost-centers' && <CostCenters />}
    </div>
  );
}
