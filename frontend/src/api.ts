export class ApiError extends Error {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, body, ...rest } = options;
  const finalHeaders: Record<string, string> = {
    ...(headers as Record<string, string>),
  };

  if (token) {
    finalHeaders['Authorization'] = `Bearer ${token}`;
  }

  if (body && !(body instanceof FormData) && !finalHeaders['Content-Type']) {
    finalHeaders['Content-Type'] = 'application/json';
  }

  const res = await fetch(`/api${path}`, {
    ...rest,
    headers: finalHeaders,
    body,
  });

  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text, function(key,value){
        if(key==='name' && typeof value==='string' && value.startsWith('Demo '))
          Object.defineProperty(this,'originalName',{value});
        if(key==='sku' && typeof value==='string' && value.startsWith('DEMO-'))
          Object.defineProperty(this,'originalSku',{value});
        if(typeof value!=='string'||!key||['mode','registration_mode','settlement_mode','access_token','email','reference','payment_reference'].includes(key))return value;
        if(!/^(.*name|.*label|sku|brand|supplier|retailer|shop|actor|code|detail|message|plate|licence|vehicle|description|title|driver_reference|business|recipient|.*_bn)$/.test(key))return value;
        return value.replaceAll('LenDen Demo Corner Shop','Rahman General Store')
          .replaceAll('LenDen Demo Market','Karim Traders')
          .replaceAll('LenDen Demo Beverage Supply','Meghna Beverage Supply')
          .replaceAll('LenDen Demo Pantry Supply','Padma Grocery Supply')
          .replace(/^(LenDen )?Demo /,'').replace(/DEMO-/g,'LD-').replace(/ডেমো ?/g,'');
      });
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    if (data && typeof data === 'object' && 'detail' in data) {
      if (typeof data.detail === 'string') {
        msg = data.detail;
      } else if (Array.isArray(data.detail)) {
        msg = data.detail
          .map((e: any) => `${(e.loc || []).join('.')}: ${e.msg}`)
          .join('; ');
      } else {
        msg = JSON.stringify(data.detail);
      }
    } else if (typeof data === 'string' && data.trim()) {
      msg = data;
    }
    const location = Array.isArray(data?.detail) ? data.detail[0]?.loc : null;
    const field = location?.[0] === 'body' && typeof location[1] === 'string' ? location[1] : undefined;
    throw new ApiError(res.status, msg, field);
  }

  if(token&&rest.method&&rest.method!=='GET'&&!path.startsWith('/activity')&&!path.endsWith('/seen')){
    window.dispatchEvent(new Event('lenden-updated'));
  }
  return data as T;
}

export function parseJwtPayload(token: string | null): Record<string, any> | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export interface AnalyticsPermissionView {
  retailer_id: number;
  supplier_id: number;
  supplier_name: string;
  granted: boolean;
  granted_at: string | null;
  revoked_at: string | null;
  updated_at: string;
}

export interface AreaDemandBucket {
  centre?: [number,number] | null;
  previous_units?:number|null;
  daily?:Record<string,number>;
  area: string;
  suppressed: boolean;
  suppression_reason: string | null;
  distinct_shop_count: number | null;
  total_units_sold: number | null;
  movement_count: number | null;
  intensity: number | null;
}

export interface HeatmapResponse {
  supplier_id: number;
  min_shops_threshold: number;
  start_date: string | null;
  end_date: string | null;
  areas: AreaDemandBucket[];
}

export interface AreaProductDemand {
  product_id: number;
  sku: string;
  product_name: string;
  category: string;
  distinct_shop_count: number;
  total_units_sold: number;
  movement_count: number;
}

export interface AreaProductsResponse {
  area: string;
  suppressed: boolean;
  suppression_reason: string | null;
  products: AreaProductDemand[];
}

export interface PermittedShopSummary {
  retailer_id: number;
  retailer_name: string;
  area: string;
  granted_at: string;
  total_units_sold: number;
  movement_count: number;
}

export interface ShopProductSale {
  product_id: number;
  sku: string;
  product_name: string;
  units_sold: number;
  movement_count: number;
}

export interface PermittedShopDetail {
  retailer_id: number;
  retailer_name: string;
  area: string;
  granted_at: string;
  total_units_sold: number;
  products: ShopProductSale[];
}

export interface DemandFilterOptions {
  start_date?: string;
  end_date?: string;
  product_id?: string;
  brand_id?: string;
  category?: string;
}

function demandQuery(options: DemandFilterOptions = {}): string {
  const params = new URLSearchParams();
  (Object.keys(options) as (keyof DemandFilterOptions)[]).forEach((key) => {
    const value = options[key];
    if (value) params.set(key, value);
  });
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function fetchAnalyticsPermissions(token: string) {
  return apiRequest<AnalyticsPermissionView[]>('/retailer/analytics/permissions', { token });
}

export function updateAnalyticsPermission(token: string, supplierId: number, granted: boolean) {
  return apiRequest<AnalyticsPermissionView>(`/retailer/analytics/permissions/${supplierId}`, {
    method: 'PUT',
    token,
    body: JSON.stringify({ granted }),
  });
}

export function fetchDemandHeatmap(token: string, options: DemandFilterOptions = {}) {
  return apiRequest<HeatmapResponse>(`/supplier/analytics/heatmap${demandQuery(options)}`, { token });
}

export function fetchAreaProductDemand(
  token: string,
  area: string,
  options: DemandFilterOptions = {}
) {
  return apiRequest<AreaProductsResponse>(
    `/supplier/analytics/heatmap/${encodeURIComponent(area)}/products${demandQuery(options)}`,
    { token }
  );
}

export function fetchPermittedShops(token: string) {
  return apiRequest<PermittedShopSummary[]>('/supplier/analytics/shops', { token });
}

export function fetchPermittedShopDetail(token: string, retailerId: number) {
  return apiRequest<PermittedShopDetail>(`/supplier/analytics/shops/${retailerId}`, { token });
}

export type InvoiceStatus = 'unpaid' | 'partially_paid' | 'paid' | 'overpaid';
export type PaymentConfirmationStatus =
  | 'pending'
  | 'verified'
  | 'test_confirmed'
  | 'failed'
  | 'reversed';

export interface InvoiceItemView {
  id: number;
  order_item_id: number;
  receipt_id: number;
  product_id: number;
  is_replacement: boolean;
  product_name: string;
  pack_label: string;
  pack_size: number;
  received_units: number;
  list_pack_price: string;
  unit_pack_price: string;
  offer_code: string | null;
  offer_label: string | null;
  offer_percent: string | null;
  gross_amount: string;
  discount_amount: string;
  line_total: string;
}

export interface InvoiceAdjustmentView {
  id: number;
  invoice_id: number;
  supplier_order_id: number;
  return_case_id: number;
  adjustment_type: 'refund' | 'credit_note';
  refund_amount?:string;
  refund_method?:string|null;
  return_settlement_reference: string | null;
  amount: string;
  currency: string;
  created_at: string;
}

export interface PaymentRecordSummary {
  id: number;
  invoice_id: number | null;
  supplier_order_id: number | null;
  payment_reference: string;
  provider: string;
  payment_phase: 'advance' | 'balance' | 'instalment' | 'full';
  amount: string;
  currency: string;
  is_test: boolean;
  confirmation_status: PaymentConfirmationStatus;
  receipt_number: string | null;
  receipt_issued_at: string | null;
  reconciled_at: string | null;
  confirmed_at: string | null;
  created_at: string;
}

export interface InvoiceView {
  invoice_id: number;
  invoice_number: string;
  supplier_order_id: number;
  retailer_id: number;
  supplier_id: number;
  retailer_name: string;
  retailer_address: string | null;
  retailer_area: string | null;
  supplier_name: string;
  supplier_address: string | null;
  supplier_tin: string | null;
  currency: string;
  gross_amount: string;
  discount_amount: string;
  subtotal_amount: string;
  adjustment_total: string;
  net_total: string;
  paid_amount: string;
  balance_due: string;
  status: InvoiceStatus;
  due_date: string | null;
  issued_at: string;
  updated_at: string;
  items: InvoiceItemView[];
  quantity_correction_total?: string;
  shortage_refund?: string;
  adjustments: InvoiceAdjustmentView[];
  payments: PaymentRecordSummary[];
}

export interface InvoicePage {
  items: InvoiceView[];
  page: number;
  page_size: number;
  total: number;
}

export interface InstalmentReceiptView {
  receipt_number: string;
  receipt_issued_at: string;
  payment_id: number;
  invoice_id: number;
  invoice_number: string;
  supplier_order_id: number;
  payment_reference: string;
  provider: string;
  payment_phase: string;
  amount: string;
  currency: string;
  confirmed_at: string | null;
  cumulative_paid: string;
  invoice_net_total: string;
  remaining_balance: string;
  instalment_index: number;
  total_verified_instalments: number;
}

export function generateInvoice(
  token: string,
  role: string,
  orderId: number
) {
  const prefix = role === 'retailer' ? '/retailer' : '/supplier';
  return apiRequest<InvoiceView>(`${prefix}/orders/${orderId}/invoice`, {
    method: 'POST',
    token,
    body: JSON.stringify({}),
  });
}

export function fetchInvoices(
  token: string,
  role: string,
  status?: InvoiceStatus | '',
  page = 1,
  pageSize = 20
) {
  const prefix = role === 'retailer' ? '/retailer' : '/supplier';
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (status) params.set('status', status);
  return apiRequest<InvoicePage>(`${prefix}/invoices?${params.toString()}`, { token });
}

export function fetchInvoice(token: string, invoiceId: number) {
  return apiRequest<InvoiceView>(`/invoices/${invoiceId}`, { token });
}

export function applyInvoiceAdjustment(token: string, invoiceId: number, returnCaseId: number) {
  return apiRequest<InvoiceView>(`/supplier/invoices/${invoiceId}/adjustments`, {
    method: 'POST',
    token,
    body: JSON.stringify({ return_case_id: returnCaseId }),
  });
}

export function fetchUnmatchedPayments(token: string, role: string) {
  const prefix = role === 'retailer' ? '/retailer' : '/supplier';
  return apiRequest<PaymentRecordSummary[]>(`${prefix}/payments/unmatched`, { token });
}

export function reconcileInvoice(
  token: string,
  invoiceId: number,
  paymentRecordIds: number[] = []
) {
  return apiRequest<InvoiceView>(`/supplier/invoices/${invoiceId}/reconcile`, {
    method: 'POST',
    token,
    body: JSON.stringify({ payment_record_ids: paymentRecordIds }),
  });
}

export function issueInstalmentReceipt(token: string, invoiceId: number, paymentId: number) {
  return apiRequest<InstalmentReceiptView>(
    `/invoices/${invoiceId}/payments/${paymentId}/receipt`,
    { method: 'POST', token }
  );
}

async function downloadFile(path: string, token: string, fallbackName: string) {
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data?.detail === 'string') message = data.detail;
    } catch {}
    throw new ApiError(res.status, message);
  }
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/.exec(disposition);
  return { blob: await res.blob(), filename: match ? match[1] : fallbackName };
}

export function downloadInvoicePdf(token: string, invoiceId: number, invoiceNumber: string) {
  return downloadFile(`/invoices/${invoiceId}/pdf`, token, `${invoiceNumber}.pdf`);
}

export function downloadReceiptPdf(
  token: string,
  invoiceId: number,
  paymentId: number,
  receiptNumber: string
) {
  return downloadFile(
    `/invoices/${invoiceId}/payments/${paymentId}/receipt/pdf`,
    token,
    `${receiptNumber}.pdf`
  );
}
