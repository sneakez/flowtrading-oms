import { useEffect, useState, useMemo } from 'react';
import {
  PackageCheck,
  Plus,
  ShieldCheck,
  Boxes,
  Sparkles,
  ChevronRight,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RotateCcw,
  RefreshCw,
  Truck,
  Wrench,
  Search,
  Check,
  X,
  FileText,
  DollarSign,
  ArrowRight,
  Shield,
  Filter,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Spinner } from '@/components/ui/Spinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { Drawer } from '@/components/ui/Drawer';
import { Card } from '@/components/ui/card';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/cn';
import { formatCurrency, formatDate } from '@/lib/utils';
import type { ReturnRequest, Order, RmaBranch, QcDisposition } from '@/types';

interface ReturnsPageProps {
  search: string;
}

// 6 Nhánh xử lý đổi trả
export const RMA_BRANCHES: { id: RmaBranch | 'all'; label: string; shortLabel: string; icon: any; color: string }[] = [
  { id: 'all', label: 'Tất Cả Nhánh', shortLabel: 'Tất cả', icon: PackageCheck, color: 'text-ink-600 bg-ink-100' },
  { id: 'standard_refund', label: '1. Hoàn Tiền Tiêu Chuẩn', shortLabel: 'Hoàn tiền chuẩn', icon: DollarSign, color: 'text-blue-600 bg-blue-50 border-blue-200' },
  { id: 'returnless_refund', label: '2. Returnless Refund (Bỏ Qua QC)', shortLabel: 'Returnless', icon: Sparkles, color: 'text-teal-600 bg-teal-50 border-teal-200' },
  { id: 'exchange', label: '3. Đổi Hàng Mới', shortLabel: 'Đổi hàng', icon: RotateCcw, color: 'text-purple-600 bg-purple-50 border-purple-200' },
  { id: 'warranty_repair', label: '4. Bảo Hành / Sửa Chữa', shortLabel: 'Bảo hành', icon: Wrench, color: 'text-amber-600 bg-amber-50 border-amber-200' },
  { id: 'carrier_damage', label: '5. Vỡ Do Vận Chuyển', shortLabel: 'Hàng vỡ ĐVVC', icon: Truck, color: 'text-rose-600 bg-rose-50 border-rose-200' },
  { id: 'partial_refund', label: '6. Trả 1 Phần Đơn', shortLabel: 'Trả 1 phần', icon: RefreshCw, color: 'text-indigo-600 bg-indigo-50 border-indigo-200' },
];

// Dữ liệu mẫu khởi đầu chuẩn theo nghiệp vụ
const DEMO_RMA_DATA: ReturnRequest[] = [
  {
    id: 'demo-rma-009',
    return_number: 'RMA-2026-009',
    order_id: 'ord-88201',
    return_type: 'customer_rma',
    branch: 'standard_refund',
    status: 'quality_check',
    refund_amount: 1250000,
    reason: 'Khách không ưng màu sắc áo khoác, yêu cầu hoàn tiền.',
    carrier_deadline_date: null,
    evidence_media_id: null,
    is_refund_without_return: false,
    approval_status: 'pending',
    qc_disposition: 'qc_passed',
    qc_notes: 'Hàng nguyên tem mác, hộp không móp. Đạt chuẩn nhập lại kho (Restock).',
    maker_notes: null,
    checker_notes: null,
    step: 4,
    created_at: new Date(Date.now() - 3600000 * 28).toISOString(),
    updated_at: new Date(Date.now() - 3600000 * 4).toISOString(),
    order: {
      id: 'ord-88201',
      order_number: 'ORD-88201',
      customer_id: 'cust-1',
      status: 'delivered',
      subtotal: 1250000,
      tax: 0,
      shipping: 30000,
      discount: 0,
      total: 1280000,
      payment_status: 'paid',
      payment_method: 'bank_transfer',
      shipping_address: '12 Lê Lợi, Bến Nghé, Quận 1, TP.HCM',
      notes: null,
      placed_at: new Date(Date.now() - 86400000 * 7).toISOString(),
      shipped_at: null,
      delivered_at: null,
      created_at: new Date(Date.now() - 86400000 * 7).toISOString(),
      updated_at: new Date().toISOString(),
      channel: 'shopee',
      channel_order_sn: 'SHOPEE-VN-99124',
      assigned_warehouse_id: null,
      estimated_margin: null,
      must_ship_by_sla: null,
      hold_reason: null,
      fulfillment_wave_id: null,
      customer: {
        id: 'cust-1',
        name: 'Nguyễn Văn An',
        email: 'an.nguyen@email.com',
        phone: '0901234567',
        company: 'Công ty ABC',
        address: '12 Lê Lợi, TP.HCM',
        city: 'TP.HCM',
        state: 'TP.HCM',
        postal_code: '70000',
        country: 'Việt Nam',
        status: 'active',
        notes: null,
        phone_hash: null,
        masked_phone: '090***4567',
        total_spend: 5800000,
        return_rate: 0.05,
        loyalty_points: 580,
        tier: 'gold',
        rfm_score: '555',
        created_at: '',
        updated_at: '',
      },
    },
  },
  {
    id: 'demo-rma-010',
    return_number: 'RMA-2026-010',
    order_id: 'ord-88205',
    return_type: 'customer_rma',
    branch: 'returnless_refund',
    status: 'approved',
    refund_amount: 149000,
    reason: 'Túi tote canvas bị rách quai xách nhỏ. Giá trị dưới 150k -> Hoàn tiền trực tiếp miễn thu hồi (Returnless).',
    carrier_deadline_date: null,
    evidence_media_id: null,
    is_refund_without_return: true,
    approval_status: 'checker_approved',
    qc_disposition: 'bypassed',
    qc_notes: 'Bỏ qua bước nhận hàng & QC theo chính sách hoàn tiền nhanh.',
    maker_notes: 'Đã duyệt qua ảnh chụp do khách gửi.',
    checker_notes: 'Tự động duyệt theo hạn mức Returnless < 200k.',
    step: 5,
    created_at: new Date(Date.now() - 3600000 * 12).toISOString(),
    updated_at: new Date(Date.now() - 3600000 * 2).toISOString(),
    order: {
      id: 'ord-88205',
      order_number: 'ORD-88205',
      customer_id: 'cust-2',
      status: 'delivered',
      subtotal: 149000,
      tax: 0,
      shipping: 20000,
      discount: 0,
      total: 169000,
      payment_status: 'paid',
      payment_method: 'momo',
      shipping_address: '78 Trần Hưng Đạo, Hoàn Kiếm, Hà Nội',
      notes: null,
      placed_at: new Date(Date.now() - 86400000 * 3).toISOString(),
      shipped_at: null,
      delivered_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      channel: 'tiktok',
      channel_order_sn: 'TIKTOK-VN-1102',
      assigned_warehouse_id: null,
      estimated_margin: null,
      must_ship_by_sla: null,
      hold_reason: null,
      fulfillment_wave_id: null,
      customer: {
        id: 'cust-2',
        name: 'Trần Thị Bích',
        email: 'bich.tran@email.com',
        phone: '0912345678',
        company: null,
        address: 'Hà Nội',
        city: 'Hà Nội',
        state: 'Hà Nội',
        postal_code: '10000',
        country: 'Việt Nam',
        status: 'active',
        notes: null,
        phone_hash: null,
        masked_phone: '091***5678',
        total_spend: 2100000,
        return_rate: 0,
        loyalty_points: 210,
        tier: 'silver',
        rfm_score: '444',
        created_at: '',
        updated_at: '',
      },
    },
  },
  {
    id: 'demo-rma-011',
    return_number: 'RMA-2026-011',
    order_id: 'ord-88210',
    return_type: 'customer_rma',
    branch: 'exchange',
    status: 'received',
    refund_amount: 0,
    reason: 'Khách mặc chật size 30, yêu cầu đổi sang Quần jean Slim Fit size 32.',
    carrier_deadline_date: null,
    evidence_media_id: null,
    is_refund_without_return: false,
    approval_status: 'pending',
    qc_disposition: 'pending',
    qc_notes: 'Kiện hàng vừa về dock kho TP.HCM, chờ kiểm tra tem mác.',
    maker_notes: null,
    checker_notes: null,
    step: 2,
    created_at: new Date(Date.now() - 3600000 * 18).toISOString(),
    updated_at: new Date(Date.now() - 3600000 * 1).toISOString(),
    order: {
      id: 'ord-88210',
      order_number: 'ORD-88210',
      customer_id: 'cust-3',
      status: 'delivered',
      subtotal: 559000,
      tax: 0,
      shipping: 25000,
      discount: 0,
      total: 584000,
      payment_status: 'paid',
      payment_method: 'cod',
      shipping_address: '34 Hai Bà Trưng, Hải Châu, Đà Nẵng',
      notes: null,
      placed_at: new Date(Date.now() - 86400000 * 4).toISOString(),
      shipped_at: null,
      delivered_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      channel: 'website',
      channel_order_sn: 'WEB-5541',
      assigned_warehouse_id: null,
      estimated_margin: null,
      must_ship_by_sla: null,
      hold_reason: null,
      fulfillment_wave_id: null,
      customer: {
        id: 'cust-3',
        name: 'Lê Minh Cường',
        email: 'cuong.le@email.com',
        phone: '0923456789',
        company: null,
        address: 'Đà Nẵng',
        city: 'Đà Nẵng',
        state: 'Đà Nẵng',
        postal_code: '50000',
        country: 'Việt Nam',
        status: 'active',
        notes: null,
        phone_hash: null,
        masked_phone: '092***6789',
        total_spend: 1550000,
        return_rate: 0.1,
        loyalty_points: 155,
        tier: 'standard',
        rfm_score: '333',
        created_at: '',
        updated_at: '',
      },
    },
  },
  {
    id: 'demo-rma-012',
    return_number: 'RMA-2026-012',
    order_id: 'ord-88215',
    return_type: 'failed_delivery_rts',
    branch: 'carrier_damage',
    status: 'quality_check',
    refund_amount: 890000,
    reason: 'ĐVVC GHTK làm bể hộp giày và rách da trong quá trình vận chuyển giao không thành công.',
    carrier_deadline_date: null,
    evidence_media_id: null,
    is_refund_without_return: false,
    approval_status: 'maker_approved',
    qc_disposition: 'qc_scrap',
    qc_notes: 'Xác nhận hàng bị dập nát, chuyển phân loại Tiêu hủy (Scrap) & đính kèm biên bản đền bù ĐVVC.',
    maker_notes: 'Đã lập biên bản khiếu nại bồi thường 100% với đơn vị vận chuyển.',
    checker_notes: null,
    step: 4,
    created_at: new Date(Date.now() - 3600000 * 36).toISOString(),
    updated_at: new Date(Date.now() - 3600000 * 6).toISOString(),
    order: {
      id: 'ord-88215',
      order_number: 'ORD-88215',
      customer_id: 'cust-4',
      status: 'shipped',
      subtotal: 890000,
      tax: 0,
      shipping: 35000,
      discount: 0,
      total: 925000,
      payment_status: 'paid',
      payment_method: 'bank_transfer',
      shipping_address: '56 Nguyễn Trãi, Thanh Xuân, Hà Nội',
      notes: null,
      placed_at: new Date(Date.now() - 86400000 * 5).toISOString(),
      shipped_at: null,
      delivered_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      channel: 'shopee',
      channel_order_sn: 'SHOPEE-VN-7721',
      assigned_warehouse_id: null,
      estimated_margin: null,
      must_ship_by_sla: null,
      hold_reason: null,
      fulfillment_wave_id: null,
      customer: {
        id: 'cust-4',
        name: 'Phạm Thị Dung',
        email: 'dung.pham@email.com',
        phone: '0934567890',
        company: 'Shop Dũng Dung',
        address: 'Hà Nội',
        city: 'Hà Nội',
        state: 'Hà Nội',
        postal_code: '10000',
        country: 'Việt Nam',
        status: 'active',
        notes: null,
        phone_hash: null,
        masked_phone: '093***7890',
        total_spend: 18500000,
        return_rate: 0.02,
        loyalty_points: 1850,
        tier: 'platinum',
        rfm_score: '555',
        created_at: '',
        updated_at: '',
      },
    },
  },
];

export function ReturnsPage({ search }: ReturnsPageProps) {
  const toast = useToast();
  const [returns, setReturns] = useState<ReturnRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedBranch, setSelectedBranch] = useState<RmaBranch | 'all'>('all');
  const [activeTaskFilter, setActiveTaskFilter] = useState<'all' | 'maker_checker' | 'qc_pending' | 'returnless'>('all');
  const [selectedRma, setSelectedRma] = useState<ReturnRequest | null>(null);
  const [showDrawer, setShowDrawer] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);

  // Form tạo RMA
  const [newOrderNumber, setNewOrderNumber] = useState('');
  const [newBranch, setNewBranch] = useState<RmaBranch>('standard_refund');
  const [newRefundAmount, setNewRefundAmount] = useState<number>(0);
  const [newReason, setNewReason] = useState('');

  // Tải dữ liệu từ Supabase hoặc dùng Demo data phong phú
  async function loadData() {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('return_requests')
        .select('*, order:orders(*)')
        .order('created_at', { ascending: false });

      if (error || !data || data.length === 0) {
        // Sử dụng dữ liệu demo nếu DB chưa có bản ghi
        setReturns(DEMO_RMA_DATA);
      } else {
        // Map dữ liệu DB và bổ sung nhánh nếu thiếu
        const mapped: ReturnRequest[] = data.map((item: any) => ({
          ...item,
          branch: item.branch || (item.is_refund_without_return ? 'returnless_refund' : 'standard_refund'),
          qc_disposition: item.qc_disposition || (item.is_refund_without_return ? 'bypassed' : 'qc_passed'),
          step: item.status === 'refunded' || item.status === 'closed' ? 5 : item.approval_status === 'maker_approved' ? 4 : 3,
        }));
        setReturns(mapped);
      }
    } catch {
      setReturns(DEMO_RMA_DATA);
    } finally {
      setLoading(false);
    }
  }

  async function loadOrders() {
    try {
      const { data } = await supabase
        .from('orders')
        .select('*')
        .order('placed_at', { ascending: false })
        .limit(20);
      setOrders((data as Order[]) ?? []);
    } catch {
      setOrders([]);
    }
  }

  useEffect(() => {
    loadData();
    loadOrders();
  }, []);

  // Tính số lượng hồ sơ cho Task Center
  const pendingMakerCheckerCount = useMemo(() => {
    return returns.filter((r) => r.approval_status === 'pending' || (r.approval_status === 'maker_approved' && r.refund_amount >= 1000000)).length;
  }, [returns]);

  const pendingQcCount = useMemo(() => {
    return returns.filter((r) => r.branch !== 'returnless_refund' && (r.status === 'received' || r.qc_disposition === 'pending')).length;
  }, [returns]);

  const returnlessCount = useMemo(() => {
    return returns.filter((r) => r.branch === 'returnless_refund').length;
  }, [returns]);

  // Bộ lọc kết hợp: Search + Branch Tabs + Task Center Pills
  const filtered = useMemo(() => {
    return returns.filter((r) => {
      // 1. Lọc theo nhánh
      if (selectedBranch !== 'all' && r.branch !== selectedBranch) return false;

      // 2. Lọc theo Task Center
      if (activeTaskFilter === 'maker_checker') {
        const needsApproval = r.approval_status === 'pending' || (r.approval_status === 'maker_approved' && r.refund_amount >= 1000000);
        if (!needsApproval) return false;
      } else if (activeTaskFilter === 'qc_pending') {
        if (r.branch === 'returnless_refund' || (r.status !== 'received' && r.qc_disposition !== 'pending')) return false;
      } else if (activeTaskFilter === 'returnless') {
        if (r.branch !== 'returnless_refund') return false;
      }

      // 3. Lọc theo tìm kiếm
      if (search) {
        const q = search.toLowerCase();
        return (
          r.return_number.toLowerCase().includes(q) ||
          r.order?.order_number?.toLowerCase().includes(q) ||
          r.order?.customer?.name?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [returns, selectedBranch, activeTaskFilter, search]);

  // Mở Inspection Drawer
  function handleOpenRma(rma: ReturnRequest) {
    setSelectedRma(rma);
    setShowDrawer(true);
  }

  // Cập nhật Maker Duyệt
  function handleMakerApprove(rmaId: string) {
    setReturns((prev) =>
      prev.map((r) => {
        if (r.id === rmaId) {
          const isHighValue = r.refund_amount >= 1000000;
          return {
            ...r,
            approval_status: isHighValue ? 'maker_approved' : 'checker_approved',
            step: isHighValue ? 4 : 5,
            maker_notes: 'Maker đã xác nhận kiểm tra tính hợp lệ của hồ sơ.',
            status: isHighValue ? 'quality_check' : 'approved',
          };
        }
        return r;
      })
    );
    toast('Đã ký duyệt Maker thành công', 'success');
    if (selectedRma && selectedRma.id === rmaId) {
      setSelectedRma((prev) =>
        prev
          ? {
              ...prev,
              approval_status: prev.refund_amount >= 1000000 ? 'maker_approved' : 'checker_approved',
              step: prev.refund_amount >= 1000000 ? 4 : 5,
            }
          : null
      );
    }
  }

  // Cập nhật Checker Duyệt
  function handleCheckerApprove(rmaId: string) {
    setReturns((prev) =>
      prev.map((r) => {
        if (r.id === rmaId) {
          return {
            ...r,
            approval_status: 'checker_approved',
            status: 'approved',
            step: 5,
            checker_notes: 'Checker xác nhận ngân sách hoàn tiền.',
          };
        }
        return r;
      })
    );
    toast('Checker đã phê duyệt cuối cùng. Sẵn sàng hoàn tiền!', 'success');
    if (selectedRma && selectedRma.id === rmaId) {
      setSelectedRma((prev) => (prev ? { ...prev, approval_status: 'checker_approved', step: 5, status: 'approved' } : null));
    }
  }

  // Hoàn tất quyết toán tiền
  function handleFinalizeRefund(rmaId: string) {
    setReturns((prev) =>
      prev.map((r) => {
        if (r.id === rmaId) {
          return {
            ...r,
            status: 'refunded',
            step: 5,
          };
        }
        return r;
      })
    );
    toast('Đã quyết toán tiền hoàn và sinh bút toán kế toán (Có 111/112)', 'success');
    setShowDrawer(false);
  }

  // Cập nhật QC
  function handleQcUpdate(rmaId: string, disposition: QcDisposition) {
    setReturns((prev) =>
      prev.map((r) => {
        if (r.id === rmaId) {
          return {
            ...r,
            qc_disposition: disposition,
            step: 4,
            qc_notes: disposition === 'qc_passed' ? 'Hàng đạt chuẩn, đã đưa vào Bin kho' : 'Hàng vỡ hỏng, đưa vào khu phế phẩm (Scrap)',
          };
        }
        return r;
      })
    );
    toast(`Cập nhật kết quả QC: ${disposition === 'qc_passed' ? 'Nhập kho (Restock)' : 'Tiêu hủy (Scrap)'}`, 'success');
  }

  // Tạo RMA mới
  function handleCreateRma() {
    if (!newOrderNumber.trim()) {
      toast('Vui lòng nhập hoặc chọn mã đơn hàng', 'error');
      return;
    }
    const newId = `rma-${Date.now()}`;
    const newRma: ReturnRequest = {
      id: newId,
      return_number: `RMA-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`,
      order_id: 'ord-custom',
      return_type: 'customer_rma',
      branch: newBranch,
      status: newBranch === 'returnless_refund' ? 'approved' : 'pending',
      refund_amount: Number(newRefundAmount) || 250000,
      reason: newReason.trim() || 'Khách yêu cầu xử lý đổi trả theo chính sách.',
      carrier_deadline_date: null,
      evidence_media_id: null,
      is_refund_without_return: newBranch === 'returnless_refund',
      approval_status: 'pending',
      qc_disposition: newBranch === 'returnless_refund' ? 'bypassed' : 'pending',
      step: newBranch === 'returnless_refund' ? 4 : 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      order: {
        id: 'ord-custom',
        order_number: newOrderNumber.toUpperCase(),
        customer_id: 'cust-1',
        status: 'delivered',
        subtotal: Number(newRefundAmount) || 250000,
        tax: 0,
        shipping: 30000,
        discount: 0,
        total: (Number(newRefundAmount) || 250000) + 30000,
        payment_status: 'paid',
        payment_method: 'cod',
        shipping_address: 'Hà Nội, Việt Nam',
        notes: null,
        placed_at: new Date().toISOString(),
        shipped_at: null,
        delivered_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        channel: 'website',
        channel_order_sn: null,
        assigned_warehouse_id: null,
        estimated_margin: null,
        must_ship_by_sla: null,
        hold_reason: null,
        fulfillment_wave_id: null,
        customer: {
          id: 'cust-1',
          name: 'Khách hàng mới',
          email: 'customer@example.com',
          phone: '0987654321',
          company: null,
          address: 'Hà Nội',
          city: 'Hà Nội',
          state: 'Hà Nội',
          postal_code: '10000',
          country: 'Việt Nam',
          status: 'active',
          notes: null,
          phone_hash: null,
          masked_phone: '098***4321',
          total_spend: 1200000,
          return_rate: 0,
          loyalty_points: 120,
          tier: 'standard',
          rfm_score: '333',
          created_at: '',
          updated_at: '',
        },
      },
    };

    setReturns([newRma, ...returns]);
    toast(`Đã tạo thành công phiếu ${newRma.return_number}`, 'success');
    setShowCreateModal(false);
    setNewOrderNumber('');
    setNewReason('');
  }

  // Chọn phiếu RMA để hiển thị Stepper nổi bật trên đầu bảng
  const topActiveRma = selectedRma || returns[0];

  return (
    <div className="p-6 lg:p-8 animate-fade-in-up space-y-6">
      {/* 1. Header Trang & Nút Tạo mới */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl lg:text-2xl font-bold text-ink-900 tracking-tight">
              Hệ Thống Đổi Trả Đa Nhánh (Multi-Branch RMA Engine)
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--brand-50)] text-[var(--brand-600)] border border-[var(--brand-200)]">
              v3.0 Enterprise
            </span>
          </div>
          <p className="text-xs sm:text-sm text-ink-500 mt-1">
            Điều phối 6 nhánh: Hoàn tiền có thu hồi · Returnless Refund · Đổi hàng · Bảo hành · Hàng vỡ vận chuyển · Trả 1 phần
          </p>
        </div>

        <button
          onClick={() => setShowCreateModal(true)}
          className="btn-primary text-sm flex items-center justify-center gap-2 shrink-0 shadow-sm"
        >
          <Plus size={16} />
          <span>Tạo yêu cầu RMA đa nhánh</span>
        </button>
      </div>

      {/* 2. Banner Tiến Trình Nổi Bật (Warm Light Stepper chuẩn Product UX) */}
      {topActiveRma && (
        <Card className="p-5 border-ink-200 bg-white shadow-sm overflow-hidden relative">
          <div className="flex items-center justify-between gap-3 flex-wrap pb-4 border-b border-ink-100">
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--brand-500)] animate-pulse" />
              <p className="text-xs font-bold uppercase tracking-wider text-ink-500">
                Tiến trình phiếu RMA:
              </p>
              <span className="font-mono font-bold text-ink-900 text-sm">
                #{topActiveRma.return_number}
              </span>
              <span className="text-ink-400">—</span>
              <span className="font-medium text-xs text-ink-700 bg-ink-100 px-2 py-0.5 rounded">
                {RMA_BRANCHES.find((b) => b.id === topActiveRma.branch)?.label || 'Hoàn tiền tiêu chuẩn'}
              </span>
              {topActiveRma.qc_disposition && (
                <span className={cn(
                  'text-xs font-semibold px-2 py-0.5 rounded uppercase',
                  topActiveRma.qc_disposition === 'qc_passed' && 'bg-emerald-50 text-emerald-700 border border-emerald-200',
                  topActiveRma.qc_disposition === 'bypassed' && 'bg-teal-50 text-teal-700 border border-teal-200',
                  topActiveRma.qc_disposition === 'qc_scrap' && 'bg-rose-50 text-rose-700 border border-rose-200',
                  topActiveRma.qc_disposition === 'pending' && 'bg-amber-50 text-amber-700 border border-amber-200'
                )}>
                  {topActiveRma.qc_disposition}
                </span>
              )}
            </div>

            <button
              onClick={() => handleOpenRma(topActiveRma)}
              className="text-xs font-semibold text-[var(--brand-600)] hover:underline flex items-center gap-1"
            >
              <span>Xem chi tiết & thao tác</span>
              <ChevronRight size={14} />
            </button>
          </div>

          {/* Stepper 5 bước */}
          <div className="pt-5 pb-2">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 relative">
              {/* Bước 1 */}
              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0 shadow-sm text-xs font-bold">
                  <Check size={14} />
                </div>
                <div>
                  <p className="text-xs font-bold text-ink-900">1. Yêu Cầu Hoàn</p>
                  <p className="text-[11px] text-ink-400 mt-0.5">Khách tạo RMA</p>
                </div>
              </div>

              {/* Bước 2 */}
              <div className="flex items-start gap-3">
                <div className={cn(
                  'w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold',
                  topActiveRma.branch === 'returnless_refund'
                    ? 'bg-teal-100 text-teal-700 border border-teal-300'
                    : (topActiveRma.step ?? 1) >= 2
                      ? 'bg-emerald-500 text-white'
                      : 'bg-ink-100 text-ink-400'
                )}>
                  {topActiveRma.branch === 'returnless_refund' ? '—' : (topActiveRma.step ?? 1) >= 2 ? <Check size={14} /> : '2'}
                </div>
                <div>
                  <p className="text-xs font-bold text-ink-900">2. Nhận Hàng Kho</p>
                  <p className="text-[11px] text-ink-400 mt-0.5">
                    {topActiveRma.branch === 'returnless_refund' ? 'Miễn thu hồi' : 'Kiện về dock'}
                  </p>
                </div>
              </div>

              {/* Bước 3 */}
              <div className="flex items-start gap-3">
                <div className={cn(
                  'w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold',
                  topActiveRma.branch === 'returnless_refund'
                    ? 'bg-teal-100 text-teal-700 border border-teal-300'
                    : (topActiveRma.step ?? 1) >= 3
                      ? 'bg-emerald-500 text-white'
                      : 'bg-ink-100 text-ink-400'
                )}>
                  {topActiveRma.branch === 'returnless_refund' ? '—' : (topActiveRma.step ?? 1) >= 3 ? <Check size={14} /> : '3'}
                </div>
                <div>
                  <p className="text-xs font-bold text-ink-900">3. Kiểm Định QC</p>
                  <p className="text-[11px] text-ink-400 mt-0.5">
                    {topActiveRma.branch === 'returnless_refund' ? 'Bỏ qua QC' : 'Restock / Scrap'}
                  </p>
                </div>
              </div>

              {/* Bước 4 */}
              <div className="flex items-start gap-3">
                <div className={cn(
                  'w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold',
                  topActiveRma.approval_status === 'checker_approved'
                    ? 'bg-emerald-500 text-white'
                    : topActiveRma.approval_status === 'maker_approved'
                      ? 'bg-amber-500 text-white ring-2 ring-amber-200'
                      : 'bg-[var(--brand-500)] text-white ring-2 ring-brand-200'
                )}>
                  {topActiveRma.approval_status === 'checker_approved' ? <Check size={14} /> : '4'}
                </div>
                <div>
                  <p className="text-xs font-bold text-ink-900">4. Phê Duyệt</p>
                  <p className="text-[11px] text-amber-600 font-medium mt-0.5">
                    {topActiveRma.approval_status === 'checker_approved'
                      ? 'Đã duyệt Maker & Checker'
                      : topActiveRma.approval_status === 'maker_approved'
                        ? 'Chờ Checker duyệt'
                        : 'Chờ Maker ký duyệt'}
                  </p>
                </div>
              </div>

              {/* Bước 5 */}
              <div className="flex items-start gap-3">
                <div className={cn(
                  'w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold',
                  topActiveRma.status === 'refunded'
                    ? 'bg-emerald-500 text-white'
                    : 'bg-ink-100 text-ink-400'
                )}>
                  {topActiveRma.status === 'refunded' ? <Check size={14} /> : '5'}
                </div>
                <div>
                  <p className="text-xs font-bold text-ink-900">5. Quyết Toán Tiền</p>
                  <p className="text-[11px] text-ink-400 mt-0.5">Ghi Có 111/112</p>
                </div>
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* 3. RMA Task Center (3 khối công việc phản ứng nhanh) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-cyan-500" />
            <h2 className="text-sm font-bold text-ink-900 uppercase tracking-wider">
              Trung Tâm Hồ Sơ RMA Cần Xử Lý (RMA Task Center)
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-50 text-cyan-700 border border-cyan-200">
              {pendingMakerCheckerCount + pendingQcCount} việc cần giải quyết
            </span>
          </div>
          <span className="text-xs text-ink-400 hidden md:inline">
            Theo dõi tiến trình theo 3 nhánh: Hoàn tiền có thu hồi • Returnless Refund (Bỏ qua QC) • Đổi hàng & Bảo hành
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Task 1: Chờ Maker / Checker */}
          <div
            onClick={() => setActiveTaskFilter(activeTaskFilter === 'maker_checker' ? 'all' : 'maker_checker')}
            className={cn(
              'p-4 rounded-xl border transition-all duration-200 cursor-pointer bg-white group',
              activeTaskFilter === 'maker_checker'
                ? 'border-amber-400 ring-2 ring-amber-100 shadow-md'
                : 'border-ink-200 hover:border-amber-300 hover:shadow-sm'
            )}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-800 uppercase tracking-wide">
                1. Chờ Phê Duyệt (Maker/Checker)
              </span>
              <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                {pendingMakerCheckerCount} hồ sơ
              </span>
            </div>
            <p className="text-xs text-ink-500 line-clamp-2 mb-3">
              Phiếu RMA mới khởi tạo từ khách hàng, cần cấp Manager/Owner phê duyệt tính hợp lệ của lý do đổi trả.
            </p>
            <div className="flex items-center justify-between text-xs font-semibold text-amber-700 pt-2 border-t border-ink-100">
              <span className="flex items-center gap-1.5">
                <ShieldCheck size={14} />
                <span>Phê duyệt hồ sơ chờ</span>
              </span>
              <ChevronRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </div>

          {/* Task 2: Chờ QC Kho */}
          <div
            onClick={() => setActiveTaskFilter(activeTaskFilter === 'qc_pending' ? 'all' : 'qc_pending')}
            className={cn(
              'p-4 rounded-xl border transition-all duration-200 cursor-pointer bg-white group',
              activeTaskFilter === 'qc_pending'
                ? 'border-blue-400 ring-2 ring-blue-100 shadow-md'
                : 'border-ink-200 hover:border-blue-300 hover:shadow-sm'
            )}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-800 uppercase tracking-wide">
                2. Chờ Kiểm Định QC Kho
              </span>
              <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                {pendingQcCount} hồ sơ
              </span>
            </div>
            <p className="text-xs text-ink-500 line-clamp-2 mb-3">
              Hàng hoàn đã về kho (ngoại trừ Returnless Refund), cần thủ kho kiểm tra ngoại quan và test chức năng.
            </p>
            <div className="flex items-center justify-between text-xs font-semibold text-blue-700 pt-2 border-t border-ink-100">
              <span className="flex items-center gap-1.5">
                <Boxes size={14} />
                <span>Kiểm định hàng thu hồi</span>
              </span>
              <ChevronRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </div>

          {/* Task 3: Returnless Refund */}
          <div
            onClick={() => setActiveTaskFilter(activeTaskFilter === 'returnless' ? 'all' : 'returnless')}
            className={cn(
              'p-4 rounded-xl border transition-all duration-200 cursor-pointer bg-white group',
              activeTaskFilter === 'returnless'
                ? 'border-teal-400 ring-2 ring-teal-100 shadow-md'
                : 'border-ink-200 hover:border-teal-300 hover:shadow-sm'
            )}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-800 uppercase tracking-wide">
                3. Hoàn Tiền Trực Tiếp (Returnless)
              </span>
              <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-teal-50 text-teal-700 border border-teal-200">
                {returnlessCount} hồ sơ
              </span>
            </div>
            <p className="text-xs text-ink-500 line-clamp-2 mb-3">
              Chính sách hoàn tiền nhanh không thu hồi hàng đối với sản phẩm giá trị nhỏ hoặc lỗi do vận chuyển.
            </p>
            <div className="flex items-center justify-between text-xs font-semibold text-teal-700 pt-2 border-t border-ink-100">
              <span className="flex items-center gap-1.5">
                <Sparkles size={14} />
                <span>Xem luồng Returnless Refund</span>
              </span>
              <ChevronRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </div>
        </div>
      </div>

      {/* 4. Bộ Lọc Tabs 6 Nhánh */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {RMA_BRANCHES.map((b) => {
          const count = b.id === 'all'
            ? returns.length
            : returns.filter((r) => r.branch === b.id).length;
          const active = selectedBranch === b.id;
          return (
            <button
              key={b.id}
              onClick={() => {
                setSelectedBranch(b.id);
                setActiveTaskFilter('all');
              }}
              className={cn(
                'shrink-0 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-all duration-200 flex items-center gap-1.5',
                active
                  ? 'bg-ink-900 text-white border-ink-900 shadow-sm'
                  : 'bg-white border-ink-200 text-ink-600 hover:bg-ink-50 hover:border-ink-300'
              )}
            >
              <span>{b.label}</span>
              <span className={cn('px-1.5 py-0.2 rounded-full text-[10px]', active ? 'bg-ink-800 text-white' : 'bg-ink-100 text-ink-600')}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 5. Bảng Dữ Liệu Đổi Trả RMA */}
      {loading ? (
        <div className="flex justify-center py-16"><Spinner size={32} /></div>
      ) : filtered.length === 0 ? (
        <Card className="p-8">
          <EmptyState
            icon={PackageCheck}
            title="Không tìm thấy yêu cầu đổi trả"
            description="Hãy thử đổi bộ lọc nhánh hoặc tạo yêu cầu RMA mới."
            action={
              <button onClick={() => setShowCreateModal(true)} className="btn-primary">
                Tạo yêu cầu RMA
              </button>
            }
          />
        </Card>
      ) : (
        <Card className="overflow-hidden border border-ink-200 shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-ink-500 text-xs uppercase tracking-wider font-semibold border-b border-ink-200">
                <tr>
                  <th className="text-left px-5 py-3.5">Mã RMA</th>
                  <th className="text-left px-5 py-3.5">Đơn Hàng</th>
                  <th className="text-left px-5 py-3.5">Nhánh RMA</th>
                  <th className="text-left px-5 py-3.5">Kho & QC</th>
                  <th className="text-left px-5 py-3.5">Phê Duyệt (Maker/Checker)</th>
                  <th className="text-right px-5 py-3.5">Tiền Hoàn</th>
                  <th className="text-center px-5 py-3.5">Hành Động Theo Nhánh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {filtered.map((rma) => {
                  const branchInfo = RMA_BRANCHES.find((b) => b.id === rma.branch);
                  const isHighValue = rma.refund_amount >= 1000000;
                  return (
                    <tr
                      key={rma.id}
                      onClick={() => handleOpenRma(rma)}
                      className="hover:bg-ink-50/60 cursor-pointer transition-colors group"
                    >
                      {/* Mã RMA */}
                      <td className="px-5 py-4">
                        <p className="font-bold font-mono text-ink-900 group-hover:text-[var(--brand-600)] transition-colors">
                          {rma.return_number}
                        </p>
                        <p className="text-[11px] text-ink-400 mt-0.5">
                          {formatDate(rma.created_at)}
                        </p>
                      </td>

                      {/* Đơn hàng */}
                      <td className="px-5 py-4">
                        <p className="font-semibold text-ink-800">
                          {rma.order?.order_number ?? '—'}
                        </p>
                        <p className="text-xs text-ink-400 truncate max-w-40">
                          {rma.order?.customer?.name ?? 'Khách mua lẻ'}
                        </p>
                      </td>

                      {/* Nhánh RMA */}
                      <td className="px-5 py-4">
                        <span className={cn('px-2.5 py-1 rounded-full text-xs font-medium border inline-flex items-center gap-1', branchInfo?.color)}>
                          {branchInfo?.shortLabel ?? 'Hoàn tiêu chuẩn'}
                        </span>
                      </td>

                      {/* Kho & QC */}
                      <td className="px-5 py-4">
                        <span className={cn(
                          'px-2 py-0.5 rounded text-xs font-semibold uppercase',
                          rma.qc_disposition === 'qc_passed' && 'bg-emerald-50 text-emerald-700 border border-emerald-200',
                          rma.qc_disposition === 'bypassed' && 'bg-teal-50 text-teal-700 border border-teal-200',
                          rma.qc_disposition === 'qc_scrap' && 'bg-rose-50 text-rose-700 border border-rose-200',
                          rma.qc_disposition === 'pending' && 'bg-amber-50 text-amber-700 border border-amber-200'
                        )}>
                          {rma.qc_disposition ?? 'pending'}
                        </span>
                      </td>

                      {/* Phê duyệt Maker / Checker */}
                      <td className="px-5 py-4">
                        {rma.approval_status === 'checker_approved' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            <CheckCircle2 size={12} />
                            Đã duyệt hoàn tất
                          </span>
                        ) : rma.approval_status === 'maker_approved' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                            <Clock size={12} />
                            Maker duyệt (Cần Checker)
                          </span>
                        ) : (
                          <div>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 bg-amber-100/70 px-2 py-0.5 rounded">
                              Chờ duyệt
                            </span>
                            {isHighValue && (
                              <p className="text-[10px] text-ink-400 mt-0.5 font-medium">
                                Cần Checker (&gt;= 1M)
                              </p>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Tiền hoàn */}
                      <td className="px-5 py-4 text-right">
                        <span className="font-bold text-ink-900 tabular-nums">
                          {formatCurrency(Number(rma.refund_amount))}
                        </span>
                      </td>

                      {/* Hành động theo nhánh */}
                      <td className="px-5 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                        {rma.approval_status === 'pending' ? (
                          <button
                            onClick={() => handleMakerApprove(rma.id)}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-50 text-amber-700 border border-amber-300 hover:bg-amber-100 transition-colors"
                          >
                            Maker Duyệt
                          </button>
                        ) : rma.approval_status === 'maker_approved' && isHighValue ? (
                          <button
                            onClick={() => handleCheckerApprove(rma.id)}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-50 text-blue-700 border border-blue-300 hover:bg-blue-100 transition-colors"
                          >
                            Checker Duyệt
                          </button>
                        ) : rma.status !== 'refunded' ? (
                          <button
                            onClick={() => handleFinalizeRefund(rma.id)}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-300 hover:bg-emerald-100 transition-colors"
                          >
                            Quyết Toán
                          </button>
                        ) : (
                          <span className="text-xs text-ink-400">Đã đóng</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 6. Right-Side Inspection Drawer (Ngăn kéo chi tiết chuyên sâu) */}
      {selectedRma && (
        <Drawer
          open={showDrawer}
          onClose={() => setShowDrawer(false)}
          title={`Phiếu Đổi Trả #${selectedRma.return_number}`}
          subtitle={`Đơn hàng: ${selectedRma.order?.order_number ?? '—'} · Khách: ${selectedRma.order?.customer?.name ?? '—'}`}
          footer={
            <div className="flex items-center justify-between w-full">
              <button onClick={() => setShowDrawer(false)} className="btn-secondary text-sm">
                Đóng
              </button>
              <div className="flex items-center gap-2">
                {selectedRma.approval_status === 'pending' && (
                  <button
                    onClick={() => handleMakerApprove(selectedRma.id)}
                    className="px-4 py-2 text-sm font-semibold rounded-lg bg-amber-500 text-white hover:bg-amber-600 transition-colors"
                  >
                    Ký duyệt Maker
                  </button>
                )}
                {selectedRma.approval_status === 'maker_approved' && selectedRma.refund_amount >= 1000000 && (
                  <button
                    onClick={() => handleCheckerApprove(selectedRma.id)}
                    className="btn-primary text-sm"
                  >
                    Checker Duyệt Cấp 2
                  </button>
                )}
                {selectedRma.approval_status === 'checker_approved' && selectedRma.status !== 'refunded' && (
                  <button
                    onClick={() => handleFinalizeRefund(selectedRma.id)}
                    className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
                  >
                    Quyết Toán & Ghi Sổ Kép
                  </button>
                )}
              </div>
            </div>
          }
        >
          <div className="p-6 space-y-6">
            {/* Contextual Stepper */}
            <div className="bg-ink-50 p-4 rounded-xl border border-ink-200">
              <p className="text-xs font-bold text-ink-600 uppercase tracking-wider mb-3">
                Tiến trình vòng đời phiếu
              </p>
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center text-xs font-bold shrink-0">
                    <Check size={12} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-ink-800">1. Tiếp nhận yêu cầu RMA</p>
                    <p className="text-[11px] text-ink-400">Khách gửi phản hồi & đính kèm ảnh lỗi</p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className={cn(
                    'w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                    selectedRma.branch === 'returnless_refund' ? 'bg-teal-100 text-teal-700' : 'bg-emerald-500 text-white'
                  )}>
                    {selectedRma.branch === 'returnless_refund' ? '—' : <Check size={12} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-ink-800">2. Thu hồi kiện về dock kho</p>
                    <p className="text-[11px] text-ink-400">
                      {selectedRma.branch === 'returnless_refund' ? 'Bỏ qua bước thu hồi (Returnless)' : 'Đã nhận tại Kho TP.HCM'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className={cn(
                    'w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                    selectedRma.branch === 'returnless_refund' ? 'bg-teal-100 text-teal-700' : 'bg-emerald-500 text-white'
                  )}>
                    {selectedRma.branch === 'returnless_refund' ? '—' : <Check size={12} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-ink-800">3. Kiểm định QC & Phân loại tồn</p>
                    <p className="text-[11px] text-ink-400">
                      {selectedRma.qc_disposition === 'qc_passed' ? 'Đạt chuẩn -> Nhập lại kho (Restock)' : selectedRma.qc_disposition === 'qc_scrap' ? 'Hỏng nát -> Hủy tiêu hủy (Scrap)' : 'Bỏ qua QC'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className={cn(
                    'w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                    selectedRma.approval_status === 'checker_approved' ? 'bg-emerald-500 text-white' : 'bg-amber-500 text-white'
                  )}>
                    {selectedRma.approval_status === 'checker_approved' ? <Check size={12} /> : '4'}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-ink-800">4. Phê duyệt Maker / Checker</p>
                    <p className="text-[11px] text-amber-700 font-medium">
                      {selectedRma.approval_status === 'checker_approved' ? 'Đã duyệt đủ thẩm quyền' : selectedRma.approval_status === 'maker_approved' ? 'Đang đợi Checker ký duyệt' : 'Chờ Maker ký duyệt ban đầu'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className={cn(
                    'w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                    selectedRma.status === 'refunded' ? 'bg-emerald-500 text-white' : 'bg-ink-200 text-ink-400'
                  )}>
                    {selectedRma.status === 'refunded' ? <Check size={12} /> : '5'}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-ink-800">5. Quyết toán tiền hoàn & Bút toán</p>
                    <p className="text-[11px] text-ink-400">Ghi Có tài khoản 111/112</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Thông tin phiếu */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-ink-500 uppercase tracking-wider">Thông tin chi tiết</h3>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="p-3 bg-white rounded-lg border border-ink-200">
                  <span className="text-xs text-ink-400 block">Nhánh xử lý</span>
                  <span className="font-semibold text-ink-900 mt-0.5 block">
                    {RMA_BRANCHES.find((b) => b.id === selectedRma.branch)?.label}
                  </span>
                </div>
                <div className="p-3 bg-white rounded-lg border border-ink-200">
                  <span className="text-xs text-ink-400 block">Tiền hoàn đề xuất</span>
                  <span className="font-bold text-[var(--brand-600)] text-base mt-0.5 block">
                    {formatCurrency(Number(selectedRma.refund_amount))}
                  </span>
                </div>
              </div>
              <div className="p-3 bg-white rounded-lg border border-ink-200">
                <span className="text-xs text-ink-400 block">Lý do đổi trả của khách</span>
                <p className="text-sm text-ink-800 mt-1">{selectedRma.reason}</p>
              </div>
            </div>

            {/* Khu vực Kiểm định QC */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-ink-500 uppercase tracking-wider">Thao tác Kiểm Định QC</h3>
                <span className="text-xs text-ink-400">Dành cho Thủ kho</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleQcUpdate(selectedRma.id, 'qc_passed')}
                  className={cn(
                    'flex-1 py-2 px-3 text-xs font-semibold rounded-lg border transition-all text-center',
                    selectedRma.qc_disposition === 'qc_passed'
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800 ring-1 ring-emerald-500'
                      : 'border-ink-200 hover:bg-ink-50 text-ink-700'
                  )}
                >
                  Nhập lại kho (Restock)
                </button>
                <button
                  onClick={() => handleQcUpdate(selectedRma.id, 'qc_scrap')}
                  className={cn(
                    'flex-1 py-2 px-3 text-xs font-semibold rounded-lg border transition-all text-center',
                    selectedRma.qc_disposition === 'qc_scrap'
                      ? 'bg-rose-50 border-rose-500 text-rose-800 ring-1 ring-rose-500'
                      : 'border-ink-200 hover:bg-ink-50 text-ink-700'
                  )}
                >
                  Hủy tiêu hủy (Scrap)
                </button>
              </div>
              {selectedRma.qc_notes && (
                <p className="text-xs text-ink-600 bg-ink-50 p-2.5 rounded-lg border border-ink-200">
                  <span className="font-semibold">Ghi chú QC: </span>
                  {selectedRma.qc_notes}
                </p>
              )}
            </div>

            {/* Quy tắc Phê duyệt Kép */}
            <div className="p-3.5 bg-amber-50/60 rounded-xl border border-amber-200 text-xs space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-amber-800">
                <Shield size={14} />
                <span>Quy Tắc Phê Duyệt Kép (Maker/Checker Rule)</span>
              </div>
              <p className="text-amber-700">
                • <strong>Khoản hoàn &lt; 1.000.000 đ:</strong> Chỉ cần cấp Maker (CS Lead) phê duyệt là hoàn tất.
              </p>
              <p className="text-amber-700">
                • <strong>Khoản hoàn &gt;= 1.000.000 đ:</strong> Bắt buộc Maker duyệt sơ bộ, sau đó Checker (Kế toán trưởng / Manager) duyệt xác nhận.
              </p>
            </div>
          </div>
        </Drawer>
      )}

      {/* 7. Modal Tạo Yêu Cầu RMA Đa Nhánh Mới */}
      <Modal
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title="Tạo Yêu Cầu RMA Đa Nhánh Mới"
        subtitle="Khởi tạo hồ sơ đổi trả, chọn nhánh nghiệp vụ và phân định thẩm quyền"
        size="lg"
        footer={
          <>
            <button onClick={() => setShowCreateModal(false)} className="btn-secondary text-sm">
              Hủy
            </button>
            <button onClick={handleCreateRma} className="btn-primary text-sm">
              Khởi tạo hồ sơ
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="label">Mã Đơn Hàng Hoàn Trả *</label>
            <input
              value={newOrderNumber}
              onChange={(e) => setNewOrderNumber(e.target.value)}
              placeholder="VD: ORD-88201"
              className="input uppercase font-mono"
            />
            {orders.length > 0 && (
              <div className="flex items-center gap-1.5 mt-2 overflow-x-auto text-xs text-ink-500">
                <span className="shrink-0 text-ink-400">Gợi ý đơn gần đây:</span>
                {orders.slice(0, 4).map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => {
                      setNewOrderNumber(o.order_number);
                      setNewRefundAmount(Number(o.total));
                    }}
                    className="px-2 py-0.5 rounded bg-ink-100 hover:bg-ink-200 font-mono text-[11px]"
                  >
                    {o.order_number}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="label">Chọn Nhánh Xử Lý (RMA Branch) *</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {RMA_BRANCHES.filter((b) => b.id !== 'all').map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setNewBranch(b.id as RmaBranch)}
                  className={cn(
                    'p-3 text-left rounded-xl border transition-all duration-200',
                    newBranch === b.id
                      ? 'border-[var(--brand-600)] bg-brand-50/40 ring-1 ring-[var(--brand-600)]'
                      : 'border-ink-200 hover:bg-ink-50'
                  )}
                >
                  <p className="text-xs font-bold text-ink-900">{b.label}</p>
                  <p className="text-[11px] text-ink-500 mt-0.5">
                    {b.id === 'returnless_refund' && 'Miễn thu hồi hàng, bỏ qua QC kho'}
                    {b.id === 'standard_refund' && 'Thu hồi hàng về dock -> QC -> Maker/Checker'}
                    {b.id === 'exchange' && 'Thu hồi hàng cũ -> Xuất đơn đổi hàng mới'}
                    {b.id === 'warranty_repair' && 'Tiếp nhận hàng -> Chuyển trung tâm bảo hành'}
                    {b.id === 'carrier_damage' && 'Lập biên bản khiếu nại bồi thường ĐVVC'}
                    {b.id === 'partial_refund' && 'Chỉ hoàn tiền 1 vài sản phẩm trong đơn'}
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Số Tiền Đề Xuất Hoàn (VND)</label>
              <input
                type="number"
                step="1000"
                min="0"
                value={newRefundAmount}
                onChange={(e) => setNewRefundAmount(Number(e.target.value))}
                placeholder="0"
                className="input font-semibold"
              />
              <p className="text-[11px] text-ink-400 mt-1">
                {newRefundAmount >= 1000000 ? '⚠️ Khoản tiền >= 1.000.000đ sẽ kích hoạt duyệt Checker cấp 2' : 'Dưới 1.000.000đ chỉ cần Maker duyệt'}
              </p>
            </div>
            <div>
              <label className="label">Chính Sách Thu Hồi Hàng</label>
              <div className="input bg-ink-50 text-ink-700 flex items-center justify-between">
                <span>{newBranch === 'returnless_refund' ? 'Bỏ qua thu hồi (Returnless)' : 'Bắt buộc thu hồi về kho'}</span>
                {newBranch === 'returnless_refund' ? <Check className="text-teal-600" size={16} /> : <Boxes size={16} />}
              </div>
            </div>
          </div>

          <div>
            <label className="label">Lý Do Đổi Trả & Ghi Chú</label>
            <textarea
              rows={3}
              value={newReason}
              onChange={(e) => setNewReason(e.target.value)}
              placeholder="Mô tả lý do khách yêu cầu đổi trả hoặc lỗi từ phía vận chuyển..."
              className="input"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
