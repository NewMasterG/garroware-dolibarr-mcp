// Reviewed business routes from the Dolibarr 24.0.4 REST classes.
// Paths, methods and fields are server-owned. A trailing ! means required.
export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
export type Operation = {
  key: string;
  method: Method;
  path: string;
  fields: string[];
  target?: string;
  draft: boolean;
  write: boolean;
};
export const catalog = new Map<string, Operation>();
const paged = 'limit page';
const notes = 'note_public note_private';
const commercial = `socid! date! ref_client fk_project cond_reglement_id mode_reglement_id date_livraison ${notes}`;
const supplier = `${commercial} ref_supplier`;
const address = 'address zip town country_id phone email';
const person = `lastname! firstname ${address} socid poste phone_pro phone_mobile`;
const modules: Record<string, string> = {
  thirdparties: `name! name_alias client fournisseur code_client code_fournisseur ${address} url vat_number`,
  contacts: person,
  products: 'ref! label! type! description price! tva_tx! status_buy barcode weight duration',
  warehouses: 'label! description address zip town country_id',
  productlots: 'fk_product! batch! eatby sellby',
  categories: 'label! type! description fk_parent color',
  proposals: `${commercial} fin_validite duree_validite`,
  orders: `${commercial} source`,
  invoices: `${commercial} type date_lim_reglement fk_facture_source`,
  supplierorders: supplier, supplierproposals: supplier,
  supplierinvoices: `${supplier} date_lim_reglement type`,
  shipments: `socid! origin_id! origin_type! date_delivery shipping_method_id tracking_number ${notes}`,
  receptions: `socid! origin_id! origin_type! date_delivery ${notes}`,
  contracts: `socid! date_contrat! ref_customer ref_supplier fk_project commercial_signature_id commercial_suivi_id ${notes}`,
  projects: 'ref! title! socid description date_start date_end budget_amount',
  tasks: 'fk_project! ref! label! description date_start date_end progress planned_workload fk_task_parent',
  agendaevents: 'userownerid! type_code! label datep datef location socid contact_id fk_project note_private percentage',
  tickets: 'subject! message! fk_soc fk_project type_code category_code severity_code email',
  interventions: 'socid! fk_project! description! date',
  bankaccounts: 'ref! label! type! currency_code! country_id! account_number bank address',
  donations: 'amount! date socid firstname lastname email label',
  members: `morphy! typeid! firstname lastname societe ${address} birth`,
  memberstypes: 'label! description amount',
  subscriptions: 'fk_adherent! dateh! datef! amount! label',
  holidays: 'fk_user! date_debut! date_fin! fk_type fk_user_validator description halfday',
  expensereports: 'fk_user_author! date_debut! date_fin! fk_user_validator note_public note_private',
  salaries: 'fk_user! label! amount! datesp dateep',
  recruitments: 'label description date_start date_end fk_soc',
  multicurrencies: 'code label',
  boms: 'ref label fk_product qty description bomtype',
  mos: 'ref label fk_product fk_bom qty fk_warehouse fk_project date_start_planned date_end_planned',
  emailtemplates: 'label! topic! type_template! content lang',
  mailings: 'title! sujet! body! email_from email_replyto',
  eventattendees: 'fk_project! fk_soc fk_socpeople email firstname lastname',
  partnerships: 'fk_soc fk_project label description date_start date_end',
  knowledgemanagement: 'question answer lang',
  users: 'login! lastname firstname email office_phone job',
};
const drafts = new Set('invoices proposals orders supplierinvoices supplierorders supplierproposals shipments receptions expensereports interventions boms mos'.split(' '));
function add(module: string, action: string, method: Method, suffix = '', fields = '', draft = false, target?: string) {
  const key = module + '.' + action;
  const root = '/' + module;
  const path = root + suffix;
  if (catalog.has(key)) throw new Error('Duplicate operation ' + key);
  catalog.set(key, { key, method, path, fields: fields.split(' ').filter(Boolean), draft, write: method !== 'GET' || key === 'accountancy.export' || key === 'users.assign_group',
    target: target ?? (suffix.startsWith('/{id}') ? root + '/{id}' : undefined) });
}
function actions(module: string, names: string, method: Method = 'POST') {
  for (const action of names.split(' ')) add(module, action, method, '/{id}/' + action);
}
for (const [module, fields] of Object.entries(modules)) {
  const base = { partnerships: '/partnerships', knowledgemanagement: '/knowledgerecords', recruitments: '/jobposition' }[module] ?? '';
  const item = base + '/{id}';
  add(module, 'list', 'GET', base, paged);
  add(module, 'get', 'GET', item);
  add(module, 'create', 'POST', base, fields + (['shipments','receptions'].includes(module) ? ' lines!' : ''));
  const editable = fields.replaceAll('!', '').split(' ').filter(field =>
    !['origin_id','origin_type','fk_facture_source'].includes(field) &&
    !(drafts.has(module) && ['socid','type'].includes(field))
  );
  add(module, 'update', 'PUT', item, editable.join(' '), drafts.has(module), '/' + module + item);
  if (module !== 'salaries') add(module, 'delete', 'DELETE', item, '', drafts.has(module), '/' + module + item);
}
for (const module of ['paiements', 'stockmovements', 'workstations']) {
  add(module, 'list', 'GET', '', paged);
  add(module, 'get', 'GET', '/{id}');
}

add('objectlinks', 'get', 'GET', '/{id}');
add('objectlinks', 'create', 'POST', '', 'fk_source! sourcetype! fk_target! targettype!');
add('objectlinks', 'delete', 'DELETE', '/{id}');
add('status', 'get', 'GET');
add('setup', 'company', 'GET', '/company');
add('setup', 'modules', 'GET', '/modules');
for (const dict of ['payment_types','payment_terms','countries','currencies','vat','units','shipping_methods','contact_types','ticket_types','holiday_types','expensereport_types','legal_form','incoterms']) {
  add('setup', dict, 'GET', '/dictionary/' + dict, paged);
}
add('documents', 'list', 'GET', '', 'modulepart! id! limit page');
add('documents', 'download', 'GET','/download','modulepart! original_file!');
add('documents', 'build', 'PUT', '/builddoc', 'modulepart! original_file! doctemplate langcode');
add('documents', 'delete', 'DELETE', '', 'modulepart! original_file!');
add('users', 'groups', 'GET', '/{id}/groups');
add('users', 'list_groups', 'GET', '/groups', paged);
add('users', 'remove_group', 'POST', '/{id}/remove-group/{group}');
add('recruitments', 'candidates', 'GET', '/candidature', paged);
add('recruitments', 'candidate', 'GET', '/candidature/{id}');
add('recruitments', 'apply', 'POST', '/candidature', 'fk_jobposition! firstname lastname email description');
add('recruitments', 'delete_candidate', 'DELETE', '/candidature/{id}', '', false, '/recruitments/candidature/{id}');

const sale = 'desc! subprice! qty! tva_tx! product_type! fk_product remise_percent date_start date_end fk_unit';
const lines: Record<string,string> = {
  invoices: sale, proposals: sale, orders: sale, contracts: sale,
  supplierinvoices: 'description! pu_ht! qty! tva_tx! product_type! fk_product remise_percent ref_supplier',
  supplierorders: 'desc! subprice! qty! tva_tx! fk_product ref_supplier remise_percent',
  interventions: 'description! date! duration!',
  expensereports: 'comments! date! value_unit! qty! vatrate! fk_c_type_fees! fk_project',
  boms: 'fk_product! qty! efficiency',
};
for (const [module, fields] of Object.entries(lines)) {
  const path = '/{id}/lines';
  const single = ['proposals','expensereports'].includes(module);
  add(module, 'add_line', 'POST', single ? '/{id}/line' : path, fields, module !== 'contracts');
  if (module === 'supplierorders') continue;
  add(module, 'lines', 'GET', path);
  add(module, 'update_line', 'PUT', path + '/{lineid}', fields, module !== 'contracts');
  add(module, 'delete_line', 'DELETE', path + '/{lineid}', '', module !== 'contracts');
}
for (const module of ['shipments','receptions']) {
  add(module, 'delete_line', 'DELETE', '/{id}/lines/{lineid}', '', true);
  add(module,'validate','POST','/{id}/validate','',true);
  actions(module,'close');
}
for (const module of ['projects','proposals','orders','invoices','supplierorders','contracts','donations','expensereports','interventions','holidays','mos','boms','knowledgemanagement']) {
  add(module, 'validate', 'POST', '/{id}/validate', ['orders','invoices','supplierorders','donations'].includes(module) ? 'idwarehouse' : '', drafts.has(module),
    module === 'knowledgemanagement' ? '/knowledgemanagement/knowledgerecords/{id}' : undefined);
}
actions('orders','reopen close setinvoiced');
actions('proposals','setinvoiced settodraft');
add('proposals','close','POST','/{id}/close','status! note_private note_public');
add('orders','from_proposal','POST','/createfromproposal/{proposalid}', '', false, '/proposals/{proposalid}');
add('orders','shipments','GET','/{id}/shipment');
add('orders','shipment','POST','/{id}/shipment/{warehouse_id}');
add('orders','settodraft','POST','/{id}/settodraft','idwarehouse');
add('invoices','from_order','POST','/createfromorder/{orderid}', '', false, '/orders/{orderid}');
add('invoices','from_contract','POST','/createfromcontract/{contractid}', '', false, '/contracts/{contractid}');
add('invoices','discounts','GET','/{id}/discount');
add('invoices','credit','POST','/{id}/markAsCreditAvailable');
add('invoices','discount','POST','/{id}/usediscount/{discountid}');
add('invoices','credit_note','POST','/{id}/usecreditnote/{discountid}');
add('supplierinvoices','validate','POST','/{id}/validate','idwarehouse', true);
for (const module of ['invoices','supplierinvoices']) {
  add(module,'payments','GET','/{id}/payments');
  add(module,'settodraft','POST','/{id}/settodraft','idwarehouse');
  add(module,'settopaid','POST','/{id}/settopaid','close_code close_note');
  actions(module,'settounpaid');
  const mode = module === 'invoices' ? 'paymentid!' : 'payment_mode_id! amount!';
  add(module,'pay','POST','/{id}/payments',`datepaye! ${mode} closepaidinvoices! accountid! num_payment comment chqemetteur chqbank`);
}
add('supplierorders','approve','POST','/{id}/approve','idwarehouse secondlevel');
add('supplierorders','makeorder','POST','/{id}/makeorder','date! method! comment');
add('contracts','activate','PUT','/{id}/lines/{lineid}/activate','datestart! dateend comment');
add('contracts','unactivate','PUT','/{id}/lines/{lineid}/unactivate','datestart! comment');
actions('contracts','close');
actions('interventions','close settodraft');
actions('expensereports','approve setpaid settodraft');
add('expensereports','deny','POST','/{id}/deny','details!');
add('expensereports','cancel','POST','/{id}/cancel','detail!');
actions('holidays','approve cancel reopen');
add('holidays','refuse','POST','/{id}/refuse','detail_refuse!');
actions('mailings','validate settodraft','PUT');
add('members','subscriptions','GET','/{id}/subscriptions');
add('members','subscribe','POST','/{id}/subscriptions','start_date! end_date! amount! label');
add('projects','tasks','GET','/{id}/tasks');
for (const module of ['tasks','projects']) add(module,'time','GET','/{id}/timespent');
add('tasks','add_time','POST','/{id}/addtimespent','date! duration! product_id user_id note progress');
add('tasks','update_time','PUT','/{id}/timespent/{timespent_id}','date! duration! product_id user_id note');
add('tasks','delete_time','DELETE','/{id}/timespent/{timespent_id}');
add('stockmovements','create','POST','','product_id! warehouse_id! qty! type! batch movementcode label price datem');
add('products','stock','GET','/{id}/stock','selected_warehouse_id');
add('products','purchase_prices','GET','/{id}/purchase_prices');
add('products','variants','GET','/{id}/variants');
add('products','components','GET','/{id}/subproducts');
add('bankaccounts','lines','GET','/{id}/lines');
add('bankaccounts','balance','GET','/{id}/balance');
add('bankaccounts','add_line','POST','/{id}/lines','date! type! label! amount! category cheque_number accountancycode datev');
add('bankaccounts','delete_line','DELETE','/{id}/lines/{line_id}');
add('bankaccounts','transfer','POST','/transfer','bankaccount_from_id! bankaccount_to_id! date! description! amount! amount_to cheque_number');
for (const module of ['orders','proposals','invoices','products','projects','interventions','tasks','tickets']) {
  if (module !== 'tickets') add(module,'contacts','GET','/{id}/contacts');
  const plural = ['projects','interventions','tasks'].includes(module);
  if (plural) add(module,'link_contact','POST','/{id}/contacts','fk_socpeople! type_contact! source!');
  else add(module,'link_contact','POST','/{id}/contact/{contactid}/{contact_type}','source');
  add(module,'unlink_contact','DELETE','/{id}/'+(module === 'tasks' ? 'contacts' : 'contact')+'/{contactid}/{contact_type}');
}
for (const module of ['thirdparties','contacts']) {
  add(module,'categories','GET','/{id}/categories');
  add(module,'link_category','PUT','/{id}/categories/{category_id}');
  add(module,'unlink_category','DELETE','/{id}/categories/{category_id}');
}
add('thirdparties','discounts','GET','/{id}/fixedamountdiscounts');
add('thirdparties','bankaccounts','GET','/{id}/bankaccounts');
add('thirdparties','representative','POST','/{id}/representative/{representative_id}');
add('thirdparties','remove_representative','DELETE','/{id}/representative/{representative_id}');
add('products','categories','GET','/{id}/categories',paged);
add('products','add_component','POST','/{id}/subproducts/add','subproduct_id! qty! incdec');
add('products','remove_component','DELETE','/{id}/subproducts/remove/{subproduct_id}');
add('products','add_purchase_price','POST','/{id}/purchase_prices','qty! buyprice! price_base_type! fourn_id! availability! ref_fourn! tva_tx! remise_percent');
add('products','delete_purchase_price','DELETE','/{id}/purchase_prices/{priceid}');
add('warehouses','products','GET','/{id}/products',paged);
add('categories','types','GET','/types');
add('categories','objects','GET','/{id}/objects','type!');
add('categories','assign','POST','/{id}/objects/{object_type}/{object_id}');
add('categories','detach','DELETE','/{id}/objects/{object_type}/{object_id}');
add('members','categories','GET','/{id}/categories',paged);
add('invoices','templates','GET','/templates',paged);
add('invoices','template','GET','/templates/{id}');
add('paiements','update','PUT','/{id}','num_payment note');
add('paiements','delete','DELETE','/{id}');
add('bankaccounts','update_line','PUT','/{id}/lines/{line_id}','label!');
add('bankaccounts','links','GET','/{id}/lines/{line_id}/links');
add('users','create_group','POST','/groups','name! note');
add('users','group','GET','/groups/{group}');
add('users','update_group','PUT','/groups/{group}','name note',false,'/users/groups/{group}');
add('users','delete_group','DELETE','/groups/{group}','',false,'/users/groups/{group}');
add('mailings','targets','GET','/{id}/targets',paged);
add('mailings','add_target','POST','/{id}/createTarget','email! firstname lastname');
add('mailings','delete_target','DELETE','/{id}/deleteTarget/{targetid}');
add('multicurrencies','rates','GET','/{id}/rates');
add('multicurrencies','update_rate','PUT','/{id}/rates','rate! date_sync');
add('mos','produce','POST','/{id}/produceandconsumeall','');
add('supplierorders','contacts','GET','/{id}/contacts','source! type');
add('supplierorders','link_contact','POST','/{id}/contact/{contactid}/{contact_type}/{source}');
add('supplierorders','unlink_contact','DELETE','/{id}/contact/{contactid}/{contact_type}/{source}');
add('thirdparties','representatives','GET','/{id}/representatives');
for (const name of ['orders','proposals','invoices']) add('thirdparties','outstanding_'+name,'GET','/{id}/outstanding'+name);
add('thirdparties','add_bankaccount','POST','/{id}/bankaccounts','label! bank iban_prefix bic owner_name');
add('thirdparties','delete_bankaccount','DELETE','/{id}/bankaccounts/{bankaccount_id}');
add('recruitments','update_candidate','PUT','/candidature/{id}','firstname lastname email description',false,'/recruitments/candidature/{id}');
add('knowledgemanagement','cancel','POST','/{id}/cancel','',false,'/knowledgemanagement/knowledgerecords/{id}');
for (const module of ['salaries','expensereports']) {
  add(module,'payments','GET','/payments',paged);
  add(module,'payment','GET','/payments/{pid}');
}

add('supplierorders','receive','POST','/{id}/receive','closeopenorder! comment! lines!');

add('webhook','triggers','GET','/triggers');
add('users','info','GET','/info');
add('projects','add_task','POST','/{id}/tasks','ref! label! description date_start date_end planned_workload');
add('projects','update_task','PUT','/{id}/tasks/{taskid}','label description date_start date_end progress planned_workload');
add('users','notifications','GET','/{id}/notifications');

// Both GETs can change state. Neither is eligible for the read dispatcher.
add('accountancy','export','GET','/exportdata','period! date_min date_max format');
add('users','assign_group','GET','/{id}/setGroup/{group}');
add('salaries','pay','POST','/{id}/payments','paiementtype! datepaye! chid! amount!');
add('expensereports','pay','POST','/{id}/payments','fk_typepayment! datep! amount!');
add('documents','upload','POST','/upload','modulepart! ref! filename! filecontent!');
add('products','attributes','GET','/attributes',paged);
add('products','attribute','GET','/attributes/{id}');
add('products','create_attribute','POST','/attributes','ref! label! position');
add('products','update_attribute','PUT','/attributes/{id}','ref label position',false,'/products/attributes/{id}');
add('products','delete_attribute','DELETE','/attributes/{id}','',false,'/products/attributes/{id}');
add('products','values','GET','/attributes/{id}/values');
add('products','create_value','POST','/attributes/{id}/values','ref! value! position',false,'/products/attributes/{id}');
add('products','value','GET','/attributes/values/{id}');
add('products','update_value','PUT','/attributes/values/{id}','ref value position',false,'/products/attributes/values/{id}');
add('products','delete_value','DELETE','/attributes/values/{id}','',false,'/products/attributes/values/{id}');

add('thirdparties','price_level','PUT','/{id}/setpricelevel/{priceLevel}');
add('thirdparties','create_discount','POST','/{id}/fixedamountdiscounts','amount_ht! tva_tx! description!');
add('thirdparties','supplier_categories','GET','/{id}/supplier_categories',paged);
add('thirdparties','link_supplier_category','PUT','/{id}/supplier_categories/{category_id}');
add('thirdparties','unlink_supplier_category','DELETE','/{id}/supplier_categories/{category_id}');
add('mailings','update_target','PUT','/{id}/updateTarget/{targetid}','email firstname lastname');
add('mailings','target','GET','/{id}/getTarget/{targetid}');
add('expensereports','delete_payment','DELETE','/{id}/payments/{idp}');
add('invoices','update_payment','PUT','/payments/{id}','num_payment!',false, '/paiements/{id}');

add('setup','triggers','GET','/actiontriggers');
add('setup','extrafields','GET','/extrafields','elementtype');
add('setup','extrafield','GET','/extrafields/{elementtype}/{attrname}');
add('setup','enable','PUT','/modules/{modulename}/enable');
add('setup','disable','PUT','/modules/{modulename}/disable');
add('contacts','create_user','POST','/{id}/createUser','login!');
add('webhook','list','GET','',paged);
add('webhook','get','GET','/{id}');

add('zapier','list','GET','/hooks',paged);
add('zapier','get','GET','/hooks/{id}');
add('zapier','modules','GET','/getmoduleschoices');
add('zapier','delete','DELETE','/hook/{id}','',false,'/zapier/hooks/{id}');
add('webhook','delete','DELETE','/{id}');
add('thirdparties','merge','PUT','/{id}/merge/{idtodelete}');
add('thirdparties','update_bankaccount','PUT','/{id}/bankaccounts/{bankaccount_id}','label bank iban_prefix bic owner_name');
add('setup','module_status','GET','/modules/status/{origin}','status');

add('projects','all_time','GET','/alltimespent',paged);
add('tasks','time_entry','GET','/{id}/getTimeSpent/{timespent_id}');
add('bankaccounts','line','GET','/lines/{line_id}');

add('members','types','GET','/types',paged);
add('members','type','GET','/types/{id}');
add('users','delete_notification','DELETE','/{id}/notifications/{notification_id}');
add('thirdparties','notifications','GET','/{id}/notifications');
add('thirdparties','delete_notification','DELETE','/{id}/notifications/{notification_id}');
add('mailings','reset_targets','PUT','/{id}/resetTargetsStatus');
for (const module of ['products','orders','proposals','invoices','projects']) {
  add(module,'by_ref','GET','/ref/{ref}');
  add(module,'by_external_ref','GET','/ref_ext/{ref_ext}');
}
add('members','create_type','POST','/types','label! description amount');
add('members','update_type','PUT','/types/{id}','label description amount',false,'/members/types/{id}');
add('members','delete_type','DELETE','/types/{id}','',false,'/members/types/{id}');

add('users','update_notification','PUT','/{id}/notifications/{notification_id}','email! enabled');
add('thirdparties','update_notification','PUT','/{id}/notifications/{notification_id}','email! enabled');
add('mos','categories','GET','/{id}/categories',paged);
add('products','sales_prices','GET','/{id}/selling_multiprices/per_customer','thirdparty_id');
add('products','volume_prices','GET','/{id}/selling_multiprices/per_quantity');
add('products','price_history','GET','/{id}/purchase_prices/logs',paged);
