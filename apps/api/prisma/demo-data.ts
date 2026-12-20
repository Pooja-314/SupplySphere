// Synthetic demo master data. Names, emails and phone numbers are fictitious.
export const SUPPLIERS = [
  { code: "SUP-001", name: "Bharat Steel & Alloys", category: "Metals", contactName: "Sanjay Kulkarni", email: "sales@bharatsteel.example", phone: "+91-20-4000-1001", address: "Chakan MIDC, Pune", paymentTerms: "NET45", leadTimeDays: 10, status: "ACTIVE", baseline: 82 },
  { code: "SUP-002", name: "Coastal Polymers", category: "Plastics", contactName: "Meena Iyer", email: "orders@coastalpoly.example", phone: "+91-44-4000-1002", address: "Ambattur, Chennai", paymentTerms: "NET30", leadTimeDays: 7, status: "ACTIVE", baseline: 76 },
  { code: "SUP-003", name: "Precision Fasteners Co.", category: "Fasteners", contactName: "Harpreet Gill", email: "hello@precisionfast.example", phone: "+91-161-400-1003", address: "Focal Point, Ludhiana", paymentTerms: "NET30", leadTimeDays: 5, status: "ACTIVE", baseline: 88 },
  { code: "SUP-004", name: "Volta Electricals", category: "Electrical", contactName: "Arjun Mehta", email: "b2b@volta.example", phone: "+91-79-4000-1004", address: "Sanand, Ahmedabad", paymentTerms: "NET60", leadTimeDays: 14, status: "ACTIVE", baseline: 71 },
  { code: "SUP-005", name: "Deccan Bearings", category: "Bearings", contactName: "Lakshmi Rao", email: "sales@deccanbearings.example", phone: "+91-40-4000-1005", address: "Balanagar, Hyderabad", paymentTerms: "NET30", leadTimeDays: 12, status: "ACTIVE", baseline: 79 },
  { code: "SUP-006", name: "Shakti Castings", category: "Castings", contactName: "Rakesh Patil", email: "info@shakticast.example", phone: "+91-231-400-1006", address: "Shiroli, Kolhapur", paymentTerms: "NET45", leadTimeDays: 21, status: "ON_PROBATION", baseline: 58 },
  { code: "SUP-007", name: "Nova Circuits", category: "Electronics", contactName: "Divya Nair", email: "orders@novacircuits.example", phone: "+91-80-4000-1007", address: "Electronic City, Bengaluru", paymentTerms: "NET30", leadTimeDays: 18, status: "ACTIVE", baseline: 84 },
  { code: "SUP-008", name: "Ganga Rubber Works", category: "Rubber", contactName: "Amit Verma", email: "sales@gangarubber.example", phone: "+91-512-400-1008", address: "Panki, Kanpur", paymentTerms: "NET30", leadTimeDays: 9, status: "ACTIVE", baseline: 73 },
  { code: "SUP-009", name: "Prime Packaging", category: "Packaging", contactName: "Neha Joshi", email: "hello@primepack.example", phone: "+91-22-4000-1009", address: "Bhiwandi, Thane", paymentTerms: "NET15", leadTimeDays: 4, status: "ACTIVE", baseline: 91 },
  { code: "SUP-010", name: "Sapphire Coatings", category: "Chemicals", contactName: "Farhan Shaikh", email: "orders@sapphirecoat.example", phone: "+91-265-400-1010", address: "Makarpura, Vadodara", paymentTerms: "NET30", leadTimeDays: 8, status: "ACTIVE", baseline: 80 },
  { code: "SUP-011", name: "Orion Motors Pvt Ltd", category: "Motors", contactName: "Kiran Desai", email: "b2b@orionmotors.example", phone: "+91-422-400-1011", address: "SIDCO, Coimbatore", paymentTerms: "NET60", leadTimeDays: 20, status: "ACTIVE", baseline: 77 },
  { code: "SUP-012", name: "Eastline Traders", category: "General", contactName: "Rupa Sen", email: "info@eastline.example", phone: "+91-33-4000-1012", address: "Howrah, Kolkata", paymentTerms: "ADVANCE", leadTimeDays: 15, status: "SUSPENDED", baseline: 41 },
];

type Raw = { sku: string; name: string; unitCode: string; standardCost: number; reorderPoint: number; safetyStock: number; leadTimeDays: number; supplier: string; profile?: "low" | "over" };
export const RAW: Raw[] = [
  { sku: "RM-STL-SHEET", name: "CRCA steel sheet 2mm", unitCode: "KG", standardCost: 68, reorderPoint: 400, safetyStock: 150, leadTimeDays: 10, supplier: "SUP-001" },
  { sku: "RM-AL-ROD", name: "Aluminium rod 25mm", unitCode: "KG", standardCost: 245, reorderPoint: 150, safetyStock: 50, leadTimeDays: 10, supplier: "SUP-001", profile: "over" },
  { sku: "RM-SHAFT-20", name: "EN8 shaft blank 20mm", unitCode: "PCS", standardCost: 180, reorderPoint: 120, safetyStock: 40, leadTimeDays: 12, supplier: "SUP-001" },
  { sku: "RM-ABS-GRAN", name: "ABS granules", unitCode: "KG", standardCost: 155, reorderPoint: 300, safetyStock: 100, leadTimeDays: 7, supplier: "SUP-002" },
  { sku: "RM-FAN-BLADE", name: "Polymer fan blade 12in", unitCode: "PCS", standardCost: 95, reorderPoint: 150, safetyStock: 50, leadTimeDays: 7, supplier: "SUP-002" },
  { sku: "RM-BOLT-M8", name: "Hex bolt M8x25 zinc", unitCode: "PCS", standardCost: 4.5, reorderPoint: 2000, safetyStock: 800, leadTimeDays: 5, supplier: "SUP-003" },
  { sku: "RM-NUT-M8", name: "Hex nut M8", unitCode: "PCS", standardCost: 1.8, reorderPoint: 2000, safetyStock: 800, leadTimeDays: 5, supplier: "SUP-003", profile: "over" },
  { sku: "RM-WASHER-M8", name: "Flat washer M8", unitCode: "PCS", standardCost: 0.9, reorderPoint: 2000, safetyStock: 800, leadTimeDays: 5, supplier: "SUP-003" },
  { sku: "RM-CU-WIRE", name: "Enamelled copper wire 0.8mm", unitCode: "M", standardCost: 12, reorderPoint: 3000, safetyStock: 1000, leadTimeDays: 14, supplier: "SUP-004" },
  { sku: "RM-CABLE-3C", name: "3-core power cable 1.5sqmm", unitCode: "M", standardCost: 38, reorderPoint: 800, safetyStock: 300, leadTimeDays: 14, supplier: "SUP-004", profile: "low" },
  { sku: "RM-SWITCH-ROT", name: "Rotary selector switch", unitCode: "PCS", standardCost: 220, reorderPoint: 60, safetyStock: 20, leadTimeDays: 14, supplier: "SUP-004" },
  { sku: "RM-BEARING-6204", name: "Ball bearing 6204-2RS", unitCode: "PCS", standardCost: 145, reorderPoint: 200, safetyStock: 80, leadTimeDays: 12, supplier: "SUP-005", profile: "low" },
  { sku: "RM-HOUSING-CAST", name: "Cast iron pump housing", unitCode: "PCS", standardCost: 1250, reorderPoint: 40, safetyStock: 15, leadTimeDays: 21, supplier: "SUP-006" },
  { sku: "RM-IMPELLER-BLANK", name: "Bronze impeller casting", unitCode: "PCS", standardCost: 640, reorderPoint: 50, safetyStock: 20, leadTimeDays: 21, supplier: "SUP-006" },
  { sku: "RM-PCB-CTRL", name: "Controller PCB rev C", unitCode: "PCS", standardCost: 1850, reorderPoint: 30, safetyStock: 10, leadTimeDays: 18, supplier: "SUP-007", profile: "low" },
  { sku: "RM-CAPACITOR-25", name: "Run capacitor 25uF", unitCode: "PCS", standardCost: 85, reorderPoint: 150, safetyStock: 50, leadTimeDays: 18, supplier: "SUP-007" },
  { sku: "RM-SEAL-NBR", name: "NBR mechanical seal", unitCode: "PCS", standardCost: 310, reorderPoint: 80, safetyStock: 30, leadTimeDays: 9, supplier: "SUP-008" },
  { sku: "RM-GASKET", name: "Rubber gasket 80mm", unitCode: "PCS", standardCost: 22, reorderPoint: 300, safetyStock: 100, leadTimeDays: 9, supplier: "SUP-008" },
  { sku: "RM-CARTON-L", name: "5-ply carton large", unitCode: "PCS", standardCost: 48, reorderPoint: 250, safetyStock: 80, leadTimeDays: 4, supplier: "SUP-009", profile: "over" },
  { sku: "RM-FOAM-INSERT", name: "EPE foam insert", unitCode: "PCS", standardCost: 18, reorderPoint: 250, safetyStock: 80, leadTimeDays: 4, supplier: "SUP-009" },
  { sku: "RM-LABEL-RATING", name: "Rating plate label", unitCode: "PCS", standardCost: 3, reorderPoint: 500, safetyStock: 150, leadTimeDays: 4, supplier: "SUP-009" },
  { sku: "RM-PAINT-BLUE", name: "Epoxy paint RAL5010", unitCode: "L", standardCost: 420, reorderPoint: 60, safetyStock: 20, leadTimeDays: 8, supplier: "SUP-010" },
  { sku: "RM-GREASE", name: "Lithium bearing grease", unitCode: "KG", standardCost: 260, reorderPoint: 25, safetyStock: 10, leadTimeDays: 8, supplier: "SUP-010" },
  { sku: "RM-MOTOR-05KW", name: "0.5 kW induction motor", unitCode: "PCS", standardCost: 3400, reorderPoint: 25, safetyStock: 10, leadTimeDays: 20, supplier: "SUP-011" },
  { sku: "RM-MOTOR-1KW", name: "1 kW induction motor", unitCode: "PCS", standardCost: 4900, reorderPoint: 20, safetyStock: 8, leadTimeDays: 20, supplier: "SUP-011", profile: "low" },
];

export const FINISHED = [
  { sku: "FG-PUMP-05", name: "Monoblock pump 0.5 HP", unitCode: "PCS", standardCost: 7800, reorderPoint: 20, safetyStock: 10, leadTimeDays: 3 },
  { sku: "FG-PUMP-10", name: "Monoblock pump 1 HP", unitCode: "PCS", standardCost: 9900, reorderPoint: 15, safetyStock: 8, leadTimeDays: 3 },
  { sku: "FG-PUMP-20", name: "Openwell pump 2 HP", unitCode: "PCS", standardCost: 14500, reorderPoint: 10, safetyStock: 5, leadTimeDays: 4 },
  { sku: "FG-FAN-12", name: "Industrial wall fan 12in", unitCode: "PCS", standardCost: 4200, reorderPoint: 25, safetyStock: 10, leadTimeDays: 2 },
  { sku: "FG-FAN-16", name: "Industrial wall fan 16in", unitCode: "PCS", standardCost: 5300, reorderPoint: 20, safetyStock: 8, leadTimeDays: 2 },
  { sku: "FG-VALVE-1IN", name: "Brass ball valve 1in", unitCode: "PCS", standardCost: 650, reorderPoint: 60, safetyStock: 20, leadTimeDays: 2 },
  { sku: "FG-CTRL-PANEL", name: "Pump starter control panel", unitCode: "PCS", standardCost: 6200, reorderPoint: 10, safetyStock: 4, leadTimeDays: 4 },
  { sku: "FG-HEATER-2KW", name: "Immersion heater 2 kW", unitCode: "PCS", standardCost: 2900, reorderPoint: 15, safetyStock: 5, leadTimeDays: 3 },
  { sku: "FG-BLOWER-1", name: "Centrifugal blower 1 HP", unitCode: "PCS", standardCost: 11800, reorderPoint: 8, safetyStock: 3, leadTimeDays: 5 },
  { sku: "FG-VALVE-2IN", name: "Brass ball valve 2in", unitCode: "PCS", standardCost: 1150, reorderPoint: 40, safetyStock: 15, leadTimeDays: 2 },
  { sku: "FG-COMPRESSOR-S", name: "Compact air compressor", unitCode: "PCS", standardCost: 18900, reorderPoint: 5, safetyStock: 2, leadTimeDays: 6 },
  { sku: "FG-MIXER-5L", name: "Bench mixer 5L", unitCode: "PCS", standardCost: 8700, reorderPoint: 6, safetyStock: 2, leadTimeDays: 4 },
  { sku: "FG-GEARBOX-10", name: "Worm gearbox 10:1", unitCode: "PCS", standardCost: 7400, reorderPoint: 8, safetyStock: 3, leadTimeDays: 5 },
  { sku: "FG-ROLLER-CNV", name: "Conveyor roller 500mm", unitCode: "PCS", standardCost: 980, reorderPoint: 50, safetyStock: 20, leadTimeDays: 2 },
  { sku: "FG-SPARES-KIT", name: "Pump service spares kit", unitCode: "PCS", standardCost: 1200, reorderPoint: 30, safetyStock: 10, leadTimeDays: 1 },
];

type C = [sku: string, qty: number, unit: string, scrapPct?: number];
export const BOMS: { code: string; product: string; components: C[]; oldVersion?: C[] }[] = [
  { code: "BOM-IMPELLER-A", product: "CMP-IMPELLER-A", components: [["RM-IMPELLER-BLANK", 1, "PCS", 3], ["RM-GREASE", 20, "G"]] },
  { code: "BOM-PUMP-05", product: "FG-PUMP-05", components: [["RM-HOUSING-CAST", 1, "PCS"], ["CMP-IMPELLER-A", 1, "PCS"], ["RM-MOTOR-05KW", 1, "PCS"], ["RM-SHAFT-20", 1, "PCS"], ["RM-BEARING-6204", 2, "PCS"], ["RM-SEAL-NBR", 1, "PCS"], ["RM-BOLT-M8", 6, "PCS", 2], ["RM-NUT-M8", 6, "PCS", 2], ["RM-PAINT-BLUE", 150, "ML", 5], ["RM-CARTON-L", 1, "PCS"]], oldVersion: [["RM-HOUSING-CAST", 1, "PCS"], ["CMP-IMPELLER-A", 1, "PCS"], ["RM-MOTOR-05KW", 1, "PCS"], ["RM-SHAFT-20", 1, "PCS"], ["RM-BEARING-6204", 2, "PCS"], ["RM-GASKET", 2, "PCS"], ["RM-BOLT-M8", 8, "PCS"], ["RM-NUT-M8", 8, "PCS"]] },
  { code: "BOM-PUMP-10", product: "FG-PUMP-10", components: [["RM-HOUSING-CAST", 1, "PCS"], ["CMP-IMPELLER-A", 1, "PCS"], ["RM-MOTOR-1KW", 1, "PCS"], ["RM-SHAFT-20", 1, "PCS"], ["RM-BEARING-6204", 2, "PCS"], ["RM-SEAL-NBR", 1, "PCS"], ["RM-BOLT-M8", 8, "PCS", 2], ["RM-NUT-M8", 8, "PCS", 2], ["RM-PAINT-BLUE", 200, "ML", 5], ["RM-CARTON-L", 1, "PCS"]] },
  { code: "BOM-PUMP-20", product: "FG-PUMP-20", components: [["RM-HOUSING-CAST", 1, "PCS"], ["CMP-IMPELLER-A", 2, "PCS"], ["RM-MOTOR-1KW", 1, "PCS"], ["RM-SHAFT-20", 1, "PCS"], ["RM-BEARING-6204", 2, "PCS"], ["RM-SEAL-NBR", 2, "PCS"], ["RM-BOLT-M8", 10, "PCS", 2], ["RM-PAINT-BLUE", 300, "ML", 5]] },
  { code: "BOM-FAN-12", product: "FG-FAN-12", components: [["RM-FAN-BLADE", 1, "PCS", 1], ["RM-MOTOR-05KW", 1, "PCS"], ["RM-STL-SHEET", 1.2, "KG", 4], ["RM-CABLE-3C", 2, "M"], ["RM-BOLT-M8", 4, "PCS"], ["RM-CARTON-L", 1, "PCS"]] },
  { code: "BOM-FAN-16", product: "FG-FAN-16", components: [["RM-FAN-BLADE", 1, "PCS", 1], ["RM-MOTOR-05KW", 1, "PCS"], ["RM-STL-SHEET", 1.6, "KG", 4], ["RM-CABLE-3C", 250, "CM"], ["RM-BOLT-M8", 4, "PCS"], ["RM-CARTON-L", 1, "PCS"]] },
  { code: "BOM-VALVE-1IN", product: "FG-VALVE-1IN", components: [["RM-AL-ROD", 0.35, "KG", 6], ["RM-GASKET", 2, "PCS"], ["RM-LABEL-RATING", 1, "PCS"]] },
  { code: "BOM-CTRL-PANEL", product: "FG-CTRL-PANEL", components: [["RM-STL-SHEET", 3, "KG", 5], ["RM-PCB-CTRL", 1, "PCS"], ["RM-SWITCH-ROT", 1, "PCS"], ["RM-CAPACITOR-25", 2, "PCS"], ["RM-CABLE-3C", 3, "M"], ["RM-LABEL-RATING", 1, "PCS"]] },
  { code: "BOM-HEATER-2KW", product: "FG-HEATER-2KW", components: [["RM-CU-WIRE", 12, "M", 3], ["RM-STL-SHEET", 0.8, "KG", 3], ["RM-CABLE-3C", 2, "M"], ["RM-LABEL-RATING", 1, "PCS"], ["RM-CARTON-L", 1, "PCS"]] },
];

export const CUSTOMERS = [
  { code: "CUS-001", name: "AgriFlow Distributors", email: "purchase@agriflow.example", city: "Nashik" },
  { code: "CUS-002", name: "Metro Builders Supply", email: "procure@metrobuild.example", city: "Mumbai" },
  { code: "CUS-003", name: "Southern Agro Pumps", email: "orders@southernagro.example", city: "Madurai" },
  { code: "CUS-004", name: "Northwind Facilities", email: "fm@northwind.example", city: "Gurugram" },
  { code: "CUS-005", name: "BlueRiver Hotels", email: "engineering@blueriver.example", city: "Goa" },
];
