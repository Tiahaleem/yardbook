import type { Role } from '@/lib/client';

/**
 * Short how-to guides shown on the Help page and behind each screen's "How do I…?" link.
 * Words in **double stars** are the exact names of buttons and menus, shown in bold.
 * Keep the steps in step with the screens: if a button is renamed, rename it here too.
 */
export interface Guide {
  id: string;
  section: 'Orders' | 'Money' | 'Deliveries' | 'Products and customers' | 'Reports' | 'Your team';
  title: string;
  sub: string;
  /** Who it is for. Empty means everyone. */
  roles?: Role[];
  intro?: string;
  steps: string[];
  tip?: string;
  /** Page to open, after /c/[companyId]. */
  open?: { href: string; label: string };
}

const LEADERS: Role[] = ['OWNER', 'MANAGER'];

export const GUIDES: Guide[] = [
  {
    id: 'take-order', section: 'Orders', title: 'Take an order', sub: 'Customer, products, review',
    steps: [
      'Go to **Orders** and press **+ New order**.',
      'Search for the customer and tap their name. Choose where the goods go, or **Customer collects from the store**.',
      'Press **Next: products**. Search for each product and type how many. The price fills in by itself. Change it only if you agreed a different price.',
      'Add a discount or transport if needed. Transport is shown on its own line, with no VAT.',
      'Press **Continue to review**, check everything, then press **Save order**.',
    ],
    tip: 'If the network drops or the page closes, what you typed is kept on this device. Open **+ New order** again and it comes back.',
    open: { href: '/orders/new', label: 'Take an order now' },
  },
  {
    id: 'approval', section: 'Orders', title: 'Orders waiting for approval', sub: 'Big discounts and credit limits',
    intro: 'An order waits for the owner when it gives more off than the limit in Settings, or when it takes a customer over their credit limit. The owner’s own orders never wait.',
    steps: [
      'The owner sees **orders waiting for your approval** on the dashboard, and a number next to **Orders**.',
      'Open the order. It says why it is waiting.',
      'The owner presses **Approve order**, or **Cancel instead** and says why.',
      'Until it is approved, it does not count as a sale and its goods cannot be loaded. You can still change it.',
    ],
    open: { href: '/orders?show=approval', label: 'See waiting orders' },
  },
  {
    id: 'change-order', section: 'Orders', title: 'Change or cancel an order', sub: 'Every change is kept',
    steps: [
      'Open the order and press **Change order**.',
      'Change the products, quantities, prices, discount, transport or delivery place, then press **Save changes**. The change is written in the order’s history.',
      'To cancel, press **Cancel order** and say why. Its stock becomes free to sell again.',
      'An order cannot be cancelled once goods have left the store, or once money is paid on it. Reverse the payments first.',
    ],
    tip: 'Sales staff can change only the orders they took. The owner and managers can change any order.',
  },
  {
    id: 'part-payment', section: 'Money', title: 'Record a part payment', sub: 'And finish it later',
    intro: 'When a customer pays some now and the rest later, record each amount as it comes in. The order shows how much is still owed until it is fully paid.',
    steps: [
      'Open the order from **Orders**, or from the customer’s page.',
      'Press **Record payment**.',
      'Type the amount they paid, not the full total. Choose transfer, cash, POS or cheque, and the date they paid.',
      'Press **Save and make receipt**. The order now says **Part paid** and shows what is left.',
      'When they pay the rest, do the same again. The day it is fully paid is saved for you.',
    ],
  },
  {
    id: 'lump-payment', section: 'Money', title: 'One payment for several orders', sub: 'Oldest orders are paid first',
    steps: [
      'Open the customer’s page and press **Record payment**.',
      'Leave **Their oldest orders first** chosen.',
      'Type the amount, or press **Use the full amount owed**. The receipt preview shows which orders it pays.',
      'Press **Save and make receipt**. One receipt covers all of them.',
    ],
    open: { href: '/payments/new', label: 'Record a payment' },
  },
  {
    id: 'reverse-payment', section: 'Money', title: 'Fix a payment recorded by mistake', sub: 'Owner or manager', roles: LEADERS,
    steps: [
      'Go to **Payments** and open the receipt.',
      'Press **This payment was a mistake? Reverse it** and say why.',
      'The receipt is stamped REVERSED, and the orders owe that money again. Nothing is deleted.',
      'If the amount was wrong, record the right amount again as a new payment.',
    ],
  },
  {
    id: 'whatsapp', section: 'Money', title: 'Send an invoice, receipt or waybill on WhatsApp', sub: 'With a link to the full copy',
    steps: [
      'Open the order and press **Invoice**, open a receipt from **Payments**, or open a waybill from **Deliveries**.',
      'Press **Send on WhatsApp**. WhatsApp opens with the customer’s number and a message ready, including a private link to the full document. Check it, then send.',
      'The customer opens the link without an account. They see exactly what the printed copy shows, and can print it or save it as a PDF.',
      'Under the buttons you can see whether the link has been opened. Opening it yourself counts too.',
      'Sent it to the wrong person? Press **Switch off**. The link stops working at once. Pressing **Send on WhatsApp** again makes a new one.',
    ],
    tip: 'The owner can add the company’s bank details and RC number in **Settings**, so they show on every invoice.',
  },
  {
    id: 'load-delivery', section: 'Deliveries', title: 'Load a delivery', sub: 'Part or all of an order',
    steps: [
      'Go to **Deliveries**. Under **To send**, press **Load** next to the order. You can also press **Load delivery** on the order itself.',
      'The boxes already show what is left to send, as far as the store allows. Change any number, or put 0 to send it later.',
      'Add the driver’s name, phone and vehicle number.',
      'Press **Load and open the waybill**. The goods come out of the store count now.',
      'Choose **Waybill only** or **Invoice + waybill**, and how many copies, then press **Print**. Give the waybill to the driver.',
    ],
    tip: 'Customers who pay first must pay before their goods can be loaded. Orders waiting for approval cannot be loaded either.',
    open: { href: '/deliveries', label: 'Open deliveries' },
  },
  {
    id: 'waybill', section: 'Deliveries', title: 'Print a waybill, alone or with the invoice', sub: 'And labelled copies',
    intro: 'Every load of goods has its own waybill, numbered like WB-0012. It lists the goods, the driver and the vehicle, with no prices.',
    steps: [
      'Open the delivery from **Deliveries**, or press **Load and open the waybill** when you load.',
      'Choose what you need: **Waybill only**, **Invoice + waybill** (both print in one go, each on its own page), or **Invoice only**.',
      'Choose how many waybill copies: 1, 2 or 3. Copies are labelled **Customer copy**, **Driver copy** and **Office copy**.',
      'Press **Print**, or **Send on WhatsApp** to send the same thing to the customer as a private link.',
      'The driver and your storekeeper sign under **Driver** and **Dispatched by**.',
    ],
    tip: 'Yardbook remembers your choice on this phone or computer, so next time it is ready as you like it.',
    open: { href: '/deliveries', label: 'Open deliveries' },
  },
  {
    id: 'confirm-delivery', section: 'Deliveries', title: 'Confirm a delivery', sub: 'Including broken or returned goods',
    steps: [
      'When the driver is back, go to **Deliveries**, then **On the way**, and press **Confirm arrival**.',
      'If everything arrived, just press **Save what arrived**.',
      'If something broke or the customer sent it back, type how many under **Broken** or **Sent back**. **Arrived** works itself out.',
      'Goods sent back go back into the store. Broken and sent-back goods stay on the order as “left to send”, so you can send them again.',
    ],
    tip: 'The truck did not go? Open the delivery and press **Cancel this delivery**. Everything goes back into the store.',
    open: { href: '/deliveries?show=way', label: 'See what is on the way' },
  },
  {
    id: 'hand-over', section: 'Deliveries', title: 'A customer collects from the store', sub: 'No driver needed',
    steps: [
      'Open the order and press **Hand over goods**. For an order with a delivery place, press **Load** and tick **The customer is collecting it here**.',
      'Check the numbers and press **Hand over and open the waybill**. It counts as delivered straight away.',
      'Print the waybill and ask the customer to sign it under **Collected by**.',
    ],
  },
  {
    id: 'add-stock', section: 'Products and customers', title: 'Add or correct stock', sub: 'When goods come in or go missing', roles: LEADERS,
    steps: [
      'When goods come in, go to **Products** and press **Add new stock**. Choose the product, type how many came in, and save.',
      'If the count is wrong (missing or damaged in the store), press **Correct stock**, type what you actually counted, and say why.',
      'Each product’s page shows every change: who, when and why. Deliveries show there too.',
    ],
    open: { href: '/products/stock?kind=add', label: 'Add new stock' },
  },
  {
    id: 'add-product', section: 'Products and customers', title: 'Add a product', sub: 'Name, unit, price and stock', roles: LEADERS,
    steps: [
      'Go to **Products** and press **+ New product**.',
      'Type the **Product name**, then the size or type if it has one (for example 100 mm).',
      'Choose how it is sold (piece, bag, tonne…) and type the price for one.',
      'Type **How many are in store now?** and, if you want a “running low” reminder, the number to be reminded at.',
      'For something made to order, turn off **Count this product**. For things like sand, turn on **Allow part amounts**.',
    ],
    open: { href: '/products/new', label: 'Add a product' },
  },
  {
    id: 'add-customer', section: 'Products and customers', title: 'Add a customer', sub: 'And their delivery places',
    steps: [
      'Go to **Customers** and press **+ New customer**.',
      'Type their name, phone number and first delivery address, and who receives the goods there.',
      'The credit limit is how much they can owe at once. 0 means they pay first. Only the owner can set credit.',
      'Press **Save customer**. To add another site later, open their page and press **+ Add a place**.',
    ],
    open: { href: '/customers/new', label: 'Add a customer' },
  },
  {
    id: 'reports', section: 'Reports', title: 'Read your reports', sub: 'Sales, money, stock and staff', roles: LEADERS,
    steps: [
      'Go to **Reports**. Choose **Sales**, **Money**, **Stock** or **Staff** at the top.',
      'Choose the dates: **This month**, **Last month**, **Last 7 days**, **This year**, or **Choose dates** for any days you want.',
      '**Sales** counts approved orders only. The arrows compare with the same number of days just before.',
      '**Money** shows what came in for those dates, and what customers owe today, by how late it is.',
      '**Stock** shows what is in the store and its value today, and what came in, left or sold in those dates.',
      'Press **Download for Excel** to open the figures in Excel, or **Print or save as PDF** to print or share them.',
    ],
    open: { href: '/reports', label: 'Open reports' },
  },
  {
    id: 'add-staff', section: 'Your team', title: 'Add your staff', sub: 'Send each person a link', roles: ['OWNER'],
    steps: [
      'Go to **Staff** and press **+ Add staff**.',
      'Type their name and email, choose their role, and press **Make their link**.',
      'Send the link with **Share on WhatsApp** or **Copy link**. It works once, and they choose their own password.',
      'To change someone’s role, press **Change** next to their name. To take away their access, press **Remove**. They are locked out at once, and their name stays in history.',
    ],
    open: { href: '/staff/add', label: 'Add staff' },
  },
  {
    id: 'roles', section: 'Your team', title: 'What each person can do', sub: 'Owner, manager, sales staff',
    steps: [
      '**Sales staff** take orders, record payments and load deliveries. They see every order, but can change only their own. They do not see the company’s money figures.',
      '**Managers** do everything sales staff do, plus products, stock, changing any order, reversing payments and seeing all history.',
      '**The owner** does everything, plus approving orders, staff, credit limits and company settings.',
    ],
  },
  {
    id: 'settings', section: 'Your team', title: 'VAT, approvals and bank details', sub: 'Owner only', roles: ['OWNER'],
    steps: [
      'Go to **Settings**.',
      'Under **Money and VAT**, choose whether to charge VAT, and the rate. This only changes new orders.',
      'Under **Approvals and credit**, set the discount limit, whether orders over a credit limit wait for you, and the normal time to pay.',
      'Add your RC number, TIN, bank account and a note for the bottom of invoices.',
      'Press **Save changes**. Every change is written in **History**.',
    ],
    open: { href: '/settings', label: 'Open settings' },
  },
  {
    id: 'board', section: 'Orders', title: 'Use the order board', sub: 'Stages, moving orders, notes',
    intro: 'The order board shows every order as a card in a column for its stage, such as Paid, In production or Dispatched. It is optional: the owner or a manager turns it on.',
    steps: [
      'Go to **Order board**. Each column is a stage; each card is an order.',
      'When your part of the work is done, press **Move on →** to send the card to the next stage. On a phone, tap **Move to…**.',
      'To send an order back, press **←** and say why, so the team knows. To skip a stage an order doesn’t need, use **Move to…**.',
      'Tap the order number to open it: read and write notes, tick **Mark as urgent** for anything that cannot wait, or press **Edit order** to fix a mistake.',
      'Tick **Only my stages** to see just the stages your team handles.',
    ],
    tip: 'Everyone sees a move on their own screen within a few seconds, without refreshing. An urgent order turns red and goes to the top of its stage until someone presses **Not urgent any more**.',
    open: { href: '/board', label: 'Open the order board' },
  },
  {
    id: 'search', section: 'Orders', title: 'Find anything', sub: 'The search at the top',
    intro: 'One search finds orders, customers, products, payments and deliveries.',
    steps: [
      'On a laptop, click the search box at the top, or press **/** on the keyboard. On a phone, tap the **magnifying glass** at the top.',
      'Type part of a name, a phone number or a product size, like **75 mm**. Or a number: **1042** for an order, **R-0004** for a receipt, **D-0003** for a delivery.',
      'Tap a result to open it. On a laptop you can also use the arrow keys and Enter.',
      'Press **See all** to open the full list with that search already filled in.',
    ],
    tip: 'You only find what your role can already open.',
  },
  {
    id: 'remind', section: 'Money', title: 'Remind a customer to pay', sub: 'A polite WhatsApp message for everything they owe',
    steps: [
      'Open the customer and press **Remind on WhatsApp**, or press **Remind** next to them in **Who owes you** on the dashboard.',
      'Check the message. It lists each unpaid order with what is left and its due date, the total, and your bank details.',
      'Choose **Friendly** or **Past due**. Past due is chosen for you when something is late. You can change any word.',
      'Leave **Add a link to each invoice** ticked so they can open the full invoice, then press **Open WhatsApp** and send it.',
      'The customer page then shows when the last reminder was opened and by whom, so two people do not chase the same customer.',
    ],
    tip: 'Add your bank details in **Settings** so they appear in every reminder.',
  },
  {
    id: 'statement', section: 'Money', title: 'Give a customer their statement', sub: 'Every order and payment, with the balance',
    steps: [
      'Open the customer and press **Statement**.',
      'Pick the dates: **This month**, **Last 3 months**, **This year**, **Everything**, or **Choose dates**.',
      'It shows what they owed before those dates (brought forward), each order and payment in date order with the running balance, and the balance at the end.',
      'Press **Print or save as PDF**, **Download for Excel**, or **Send on WhatsApp**. The WhatsApp link shows the same dates and stays up to date until today.',
    ],
    tip: 'Orders waiting for approval, cancelled orders and reversed payments are left out, so the balance matches what they really owe.',
  },
  {
    id: 'price-list', section: 'Products and customers', title: 'Share your price list', sub: 'On WhatsApp, printed or as a PDF',
    steps: [
      'Open **Products** and press **Price list**.',
      'Press **Send on WhatsApp**. The prices go in the message, with a private link to the full list. WhatsApp asks who to send it to.',
      'The link always shows your current prices, so a customer who opens it next month sees the new prices.',
      'Press **Print or save as PDF** for a paper copy or a file to attach anywhere.',
    ],
    tip: 'Products you no longer sell are left out. To stop an old link working, press **Switch off** under the buttons.',
  },
  {
    id: 'goals', section: 'Money', title: 'Set a goal and see how far you have come', sub: 'For the year, and each month if you like',
    intro: 'A goal is a number you aim for, like ₦500,000,000 this year. It is not a test: the point is to see how far you have come.',
    steps: [
      'Open **Goals** in the menu (on a phone, under **More**).',
      'Type the goal for the year and press **Save goal**. Under **Month by month**, press **Set a goal** next to any month to add a goal for that month.',
      'The dashboard shows how much has come in so far, what is left, and your best month.',
      'When you pass 25%, 50%, 75% and 100% of the year’s goal, the bell tells you. A month’s goal tells you when it is reached.',
      'Use the arrows next to the year to look back at past years or plan the next one.',
    ],
    tip: 'Goals count **money received** unless you choose **Sales** at the bottom of the Goals page. Only the owner can set goals; managers can see them, and sales staff too if you allow it.',
  },
  {
    id: 'practice', section: 'Your team', title: 'Practice with sample data', sub: 'Try anything without touching your real records',
    intro: 'A practice company is a copy of a small yard, filled with sample products, customers and orders. It is free and only you can see it.',
    steps: [
      'On the dashboard, in **Getting started**, press **Try it with sample data**. Your practice company opens in a few seconds.',
      'Try anything: take orders, record payments, load deliveries, send invoices. A yellow banner at the top reminds you it is practice.',
      'To go back, press **Go to my company** in the banner. Both companies are in your list, and you can switch any time.',
      'Done practising? Press **Remove it** in the banner. You can open a fresh one any time.',
    ],
    tip: 'A practice company cannot have staff and is never billed. Nothing in it ever mixes with your real company.',
  },
  {
    id: 'bell', section: 'Your team', title: 'Notifications', sub: 'The bell at the top',
    intro: 'The bell shows a red number when something needs you. It updates by itself within a few seconds while the app is open.',
    steps: [
      'Tap the **bell** at the top of any page to see what is new.',
      'Tap a message to open the order, payment, delivery or product it is about. It is then marked as read.',
      'Press **Mark all as read** to clear the number.',
      'Don’t want a message each time an order reaches your team’s stage? Untick **Tell me when an order reaches my team’s stage** at the bottom of the list.',
    ],
    tip: 'Urgent notes go to the team handling that order, and to the owner. The owner hears about orders waiting for approval; the owner and managers hear about payments and deliveries. You never get a message for something you did yourself, except low stock: the owner and managers always hear when a product drops to its reminder number, and again if it runs out.',
  },
  {
    id: 'board-setup', section: 'Your team', title: 'Set up the order board', sub: 'Stages, teams, which orders', roles: ['OWNER', 'MANAGER'],
    steps: [
      'Go to **Order board** and press **Edit stages** (or **Set up the order board** the first time).',
      'Switch on **Use the order board**.',
      'Name your stages in the order your work goes. Use the arrows to reorder them.',
      'Under **Your teams**, add teams with your own names, like Factory or Drivers, and choose who is in each.',
      'Give each stage to a team, or leave it as **Everyone**. Then press **Save**.',
    ],
    tip: 'Choose whether every new order goes on the board, or only the ones staff switch on when taking the order.',
    open: { href: '/board/setup', label: 'Open the board settings' },
  },
  {
    id: 'billing', section: 'Your team', title: 'Pay for the app', sub: 'Trial, plans and Paystack', roles: ['OWNER'],
    intro: 'Every new company gets a 14-day free trial. Plans differ only in how many staff you can add; every plan has every feature.',
    steps: [
      'Go to **Settings**, then **Plan and billing**.',
      'Choose **Monthly** or **Yearly** (yearly is 2 months free).',
      'Press the button on the plan you want. Paystack opens; pay by card, bank transfer or USSD.',
      'You come back to the app, which checks the payment with Paystack and switches your plan on.',
      'To move to a bigger plan, press **Move up now**. You pay only the difference for the time already paid for.',
    ],
    tip: 'If a plan ends, nothing is lost. You can still see everything, but new orders and new staff wait until you pay again.',
    open: { href: '/settings/billing', label: 'Open plan and billing' },
  },
  {
    id: 'network', section: 'Your team', title: 'When the network drops', sub: 'Nothing is lost or doubled',
    steps: [
      'An order you are typing is kept on the device. Open **+ New order** again and it comes back.',
      'If saving fails, press the button again when the network is back. Pressing twice never makes two orders, payments or deliveries.',
      'If the app says someone else changed something while you were working, look again, then save.',
    ],
  },
  {
    id: 'history', section: 'Your team', title: 'See who changed what', sub: 'Every change is kept', roles: LEADERS,
    steps: [
      '**History** lists every change in the company: who did it, and when.',
      'Each order has its own history at the bottom of its page.',
      'Each product’s page lists every stock change, including deliveries.',
    ],
    open: { href: '/history', label: 'Open history' },
  },
];

export const guidesFor = (role: Role) => GUIDES.filter((g) => !g.roles || g.roles.includes(role));
export const guide = (id: string) => GUIDES.find((g) => g.id === id);
export const POPULAR = ['take-order', 'part-payment', 'add-stock', 'add-staff', 'whatsapp', 'confirm-delivery'];
