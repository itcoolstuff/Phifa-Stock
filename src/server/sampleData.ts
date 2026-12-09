import { AuthUser } from '../shared/types.ts';
import { logAudit } from './audit.ts';
import { runInTransaction } from './db.ts';
import { syncNotifications } from './notifications.ts';

export function loadSampleTestData(actor: AuthUser, ipAddress: string): {
  productsCreated: number;
  ordersCreated: number;
  receptionsCreated: number;
} {
  return runInTransaction((db) => {
    const existingSample = db
      .prepare(`SELECT COUNT(*) AS cnt FROM products WHERE is_sample = 1`)
      .get() as { cnt: number };

    if (existingSample.cnt > 0) {
      throw new Error('Sample test dataset is already loaded.');
    }

    const now = new Date();
    const iso = (daysAgo: number) =>
      new Date(now.getTime() - daysAgo * 86400_000).toISOString();
    const dateStr = (daysAgo: number) => iso(daysAgo).slice(0, 10);

    const sampleProducts = [
      {
        code: 'SAMPLE-PAINT-GAL',
        name: '[SAMPLE] Industrial Protective Paint 1 Gal',
        category: 'Coatings & Paint',
        unit: 'Gal',
        stock: 28,
        min: 15,
        crit: 5,
        location: 'Aisle A-01',
        price: 160,
        desc: 'Sample test item demonstrating active stock & sales issue slip.',
      },
      {
        code: 'SAMPLE-FILTER-HD',
        name: '[SAMPLE] Heavy Duty Hydraulic Filter',
        category: 'Filters',
        unit: 'Unit',
        stock: 60,
        min: 30,
        crit: 10,
        location: 'Aisle B-04',
        price: 42.5,
        desc: 'Sample item demonstrating partial deliveries (ordered 100, received 30 + 30).',
      },
      {
        code: 'SAMPLE-BELT-V12',
        name: '[SAMPLE] Drive V-Belt Series 12',
        category: 'Transmission',
        unit: 'Piece',
        stock: 12,
        min: 15,
        crit: 5,
        location: 'Aisle C-02',
        price: 18,
        desc: 'Sample item demonstrating Low Stock warning threshold.',
      },
      {
        code: 'SAMPLE-SEAL-KIT',
        name: '[SAMPLE] Valve Seal Maintenance Kit',
        category: 'Seals & Gaskets',
        unit: 'Kit',
        stock: 4,
        min: 12,
        crit: 5,
        location: 'Aisle C-08',
        price: 55,
        desc: 'Sample item demonstrating Critical Stock alert.',
      },
      {
        code: 'SAMPLE-SPARK-X4',
        name: '[SAMPLE] Ignition Spark Plug X4',
        category: 'Electrical',
        unit: 'Unit',
        stock: 0,
        min: 20,
        crit: 8,
        location: 'Aisle D-01',
        price: 9.75,
        desc: 'Sample item demonstrating Out-of-Stock alert.',
      },
    ];

    const insertProduct = db.prepare(`
      INSERT INTO products (
        product_code, name, category, unit, current_stock, min_threshold, critical_threshold,
        storage_location, unit_price, description, is_active, is_sample, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
    `);

    const productIds: Record<string, number> = {};
    for (const p of sampleProducts) {
      const res = insertProduct.run(
        p.code,
        p.name,
        p.category,
        p.unit,
        p.stock,
        p.min,
        p.crit,
        p.location,
        p.price,
        p.desc,
        iso(20),
        iso(0)
      );
      productIds[p.code] = Number(res.lastInsertRowid);
    }

    // Initial stock baseline entries
    const insertMove = db.prepare(`
      INSERT INTO stock_movements (
        reference, product_id, movement_type, quantity_delta, previous_stock, resulting_stock,
        created_at, recorded_by_user_id, reason, related_po_id, related_reception_id, issue_slip_id, is_sample
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    insertMove.run(
      'SAMPLE-MOV-0001',
      productIds['SAMPLE-PAINT-GAL'],
      'ENTRY',
      35,
      0,
      35,
      iso(14),
      actor.id,
      '[SAMPLE] Initial test stock entry',
      null,
      null,
      null
    );

    insertMove.run(
      'SAMPLE-MOV-0002',
      productIds['SAMPLE-BELT-V12'],
      'ENTRY',
      12,
      0,
      12,
      iso(14),
      actor.id,
      '[SAMPLE] Initial test stock entry',
      null,
      null,
      null
    );

    insertMove.run(
      'SAMPLE-MOV-0003',
      productIds['SAMPLE-SEAL-KIT'],
      'ENTRY',
      4,
      0,
      4,
      iso(12),
      actor.id,
      '[SAMPLE] Initial test stock entry',
      null,
      null,
      null
    );

    // Sample Issue Slip & EXIT movement
    const slipRes = db
      .prepare(
        `INSERT INTO issue_slips (
          slip_number, issue_date, branch_name, document_type, transaction_status,
          client_number, client_name, client_address, client_phone, seller_name, depot_type,
          remarks, total_articles, total_amount, balance_due, currency_code, show_financials,
          recorded_by_user_id, is_sample, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?)`
      )
      .run(
        'SAMPLE-SLIP-001',
        dateStr(1),
        'Main Depot',
        'Stock Issue / Sales Slip',
        'ISSUED',
        'SAMPLE-CL-001',
        '[SAMPLE] Test Workshop Client',
        'Sample Address Line',
        '000-000-0000',
        actor.fullName,
        'A',
        '[SAMPLE] Sample issue slip for document preview testing.',
        1,
        1120,
        1120,
        'USD',
        actor.id,
        iso(1)
      );

    const slipId = Number(slipRes.lastInsertRowid);
    db.prepare(
      `INSERT INTO issue_slip_items (
        issue_slip_id, product_id, product_code, location, description, category, quantity, unit_price, total_price
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      slipId,
      productIds['SAMPLE-PAINT-GAL'],
      'SAMPLE-PAINT-GAL',
      'Aisle A-01',
      '[SAMPLE] Industrial Protective Paint 1 Gal',
      'Coatings & Paint',
      7,
      160,
      1120
    );

    insertMove.run(
      'SAMPLE-MOV-0004',
      productIds['SAMPLE-PAINT-GAL'],
      'EXIT',
      -7,
      35,
      28,
      iso(1),
      actor.id,
      '[SAMPLE] Issued via slip SAMPLE-SLIP-001',
      null,
      null,
      slipId
    );

    // Sample PO #1: Partially Received (100 ordered -> 30 + 30 received -> 40 remaining)
    const po1Res = db
      .prepare(
        `INSERT INTO purchase_orders (
          po_reference, supplier_name, supplier_contact, order_date, expected_delivery_date,
          status, remarks, created_by_user_id, is_sample, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'Partially Received', ?, ?, 1, ?, ?)`
      )
      .run(
        'SAMPLE-PO-2026-01',
        '[SAMPLE] Test Industrial Supply',
        'sample-supplier@example.invalid',
        dateStr(10),
        dateStr(-5),
        '[SAMPLE] Demonstrates partial delivery tracking (100 ordered: 30 + 30 received).',
        actor.id,
        iso(10),
        iso(0)
      );

    const po1Id = Number(po1Res.lastInsertRowid);
    const po1LineRes = db
      .prepare(
        `INSERT INTO purchase_order_lines (po_id, product_id, qty_ordered, qty_received)
         VALUES (?, ?, 100, 60)`
      )
      .run(po1Id, productIds['SAMPLE-FILTER-HD']);
    const po1LineId = Number(po1LineRes.lastInsertRowid);

    const rec1Res = db
      .prepare(
        `INSERT INTO receptions (
          reception_sheet_number, po_id, po_line_id, product_id, reception_date,
          qty_received, qty_expected_from_order, qty_received_to_date, qty_remaining,
          received_by, recorded_by_user_id, remarks, over_receive_authorized, is_sample, created_at
        ) VALUES (?, ?, ?, ?, ?, 30, 100, 30, 70, ?, ?, ?, 0, 1, ?)`
      )
      .run(
        'SAMPLE-REC-001',
        po1Id,
        po1LineId,
        productIds['SAMPLE-FILTER-HD'],
        dateStr(6),
        'Warehouse Receiver A',
        actor.id,
        '[SAMPLE] First partial delivery (30 units).',
        iso(6)
      );
    const rec1Id = Number(rec1Res.lastInsertRowid);

    insertMove.run(
      'SAMPLE-MOV-0005',
      productIds['SAMPLE-FILTER-HD'],
      'ENTRY',
      30,
      0,
      30,
      iso(6),
      actor.id,
      '[SAMPLE] Reception SAMPLE-REC-001 (PO SAMPLE-PO-2026-01)',
      po1Id,
      rec1Id,
      null
    );

    const rec2Res = db
      .prepare(
        `INSERT INTO receptions (
          reception_sheet_number, po_id, po_line_id, product_id, reception_date,
          qty_received, qty_expected_from_order, qty_received_to_date, qty_remaining,
          received_by, recorded_by_user_id, remarks, over_receive_authorized, is_sample, created_at
        ) VALUES (?, ?, ?, ?, ?, 30, 100, 60, 40, ?, ?, ?, 0, 1, ?)`
      )
      .run(
        'SAMPLE-REC-002',
        po1Id,
        po1LineId,
        productIds['SAMPLE-FILTER-HD'],
        dateStr(0),
        'Warehouse Receiver B',
        actor.id,
        '[SAMPLE] Second partial delivery (30 units). Remaining: 40.',
        iso(0)
      );
    const rec2Id = Number(rec2Res.lastInsertRowid);

    insertMove.run(
      'SAMPLE-MOV-0006',
      productIds['SAMPLE-FILTER-HD'],
      'ENTRY',
      30,
      30,
      60,
      iso(0),
      actor.id,
      '[SAMPLE] Reception SAMPLE-REC-002 (PO SAMPLE-PO-2026-01)',
      po1Id,
      rec2Id,
      null
    );

    // Sample PO #2: Overdue Pending PO
    const po2Res = db
      .prepare(
        `INSERT INTO purchase_orders (
          po_reference, supplier_name, supplier_contact, order_date, expected_delivery_date,
          status, remarks, created_by_user_id, is_sample, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'Pending', ?, ?, 1, ?, ?)`
      )
      .run(
        'SAMPLE-PO-2026-02',
        '[SAMPLE] Test Electrical Parts',
        'parts-sample@example.invalid',
        dateStr(14),
        dateStr(3),
        '[SAMPLE] Overdue pending PO for notification testing.',
        actor.id,
        iso(14),
        iso(14)
      );
    const po2Id = Number(po2Res.lastInsertRowid);
    db.prepare(
      `INSERT INTO purchase_order_lines (po_id, product_id, qty_ordered, qty_received)
       VALUES (?, ?, 50, 0)`
    ).run(po2Id, productIds['SAMPLE-SPARK-X4']);

    syncNotifications(db);

    logAudit(
      {
        userId: actor.id,
        username: actor.username,
        action: 'LOAD_SAMPLE_DATA',
        entityType: 'SYSTEM',
        details: 'Loaded clearly-marked [SAMPLE] test dataset (5 products, 2 POs, 2 receptions, 1 issue slip)',
        ipAddress,
      },
      db
    );

    return { productsCreated: 5, ordersCreated: 2, receptionsCreated: 2 };
  });
}

export function clearSampleTestData(actor: AuthUser, ipAddress: string): void {
  runInTransaction((db) => {
    db.prepare(`DELETE FROM stock_movements WHERE is_sample = 1`).run();
    db.prepare(`DELETE FROM receptions WHERE is_sample = 1`).run();
    db.prepare(`DELETE FROM issue_slips WHERE is_sample = 1`).run();
    db.prepare(`DELETE FROM purchase_orders WHERE is_sample = 1`).run();
    db.prepare(`DELETE FROM products WHERE is_sample = 1`).run();

    syncNotifications(db);

    logAudit(
      {
        userId: actor.id,
        username: actor.username,
        action: 'CLEAR_SAMPLE_DATA',
        entityType: 'SYSTEM',
        details: 'Removed all [SAMPLE] test records from centralized database',
        ipAddress,
      },
      db
    );
  });
}
