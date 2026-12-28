# New tasks from Alex

Alex sent 18 messages on Telegram between 04:31 PM and 05:17 PM (screenshots saved on 28 December 2026). Together they make 16 tasks, because three of the messages are about the same row.

The tasks are for two different apps:

- **MacroPulse**, the macro dashboard: tasks 1 to 6. Folder: `E:\EC\New_Project`
- **Stock Analyzer**: tasks 7 to 16. Folder: `E:\EC\StockAnalyzerDashboard`

Eleven tasks only remove something. One moves a section, two fix something, and two add a new feature.

In each task, “Alex said” shows the exact words from Telegram. “What it means” and “What to do” explain them in simple words. “Good to know” is extra information from checking the code. Alex did not say it.

## All tasks at a glance

Size is a rough guess of how much work each task is.

**MacroPulse**

| No. | Task | Type | Where | Size |
|---|---|---|---|---|
| 1 | Remove the “Earnings revision index” card | Remove | Overview | Small |
| 2 | Remove the whole market price row | Remove | Overview | Small |
| 3 | Score the macro numbers against history since 1997 | Fix | Overview | Large |
| 4 | Remove the “10Y breakeven” button, but keep the line | Remove | Overview | Small |
| 5 | Redo the “Earnings revisions” chart with all S&P 500 companies, or remove it | Fix or remove | Overview | Large |
| 6 | Remove “Charts” from the side menu | Remove | Side menu | Small |

**Stock Analyzer**

| No. | Task | Type | Where | Size |
|---|---|---|---|---|
| 7 | Remove the EPS option | Remove | Top bar | Small |
| 8 | Remove the Exchange filter | Remove | Top bar | Small |
| 9 | Remove the “Price performance” and “Net profit” card | Remove | Overview tab | Small |
| 10 | Move “All-time net income vs stock gain” higher | Move | Overview tab | Small |
| 11 | Remove Market cap and Enterprise value from “Capital structure” | Remove | Financials & Health tab | Small |
| 12 | Remove the “Revenue to profit conversion” graph | Remove | Financials & Health tab | Small |
| 13 | Remove the “EPS growth + dividend yield − price growth” column | Remove | Market Screener tab | Small |
| 14 | Remove the “Since-listing gain” column | Remove | Market Screener tab | Small |
| 15 | Make the columns draggable, left and right | New | Market Screener tab | Medium |
| 16 | Add a way to show or hide any column | New | Market Screener tab | Medium |

## Questions to ask Alex

Five points are not fully clear from the messages. You can send Alex these questions. Each one also has a safe choice to follow until you get an answer.

1. **DXY (task 2):** You asked to add DXY, then you asked to remove the whole row. Do you still want DXY somewhere on the page?  
   Until Alex answers: remove the row and leave DXY out.
2. **Old data (task 3):** Some data does not go back to 1997. The official 10-year real yield starts in 2003, and Global M2 can only start around 1999. Can those start from their oldest date?  
   Until Alex answers: use the oldest date each one has.
3. **Earnings in the score (tasks 3 and 5):** Earnings revisions is 25% of the score, but it has almost no saved history. Should it stay in the score if we cannot get the history?  
   Until Alex answers: finish task 5 first, because its result decides this.
4. **Charts menu (task 6):** Should the whole Charts section go from the menu, or only the four links under it?  
   Until Alex answers: remove the whole section.
5. **EPS (task 7):** Should EPS go only from the Profit switch at the top, or from the whole app? It is also in the P/E card, the earnings chart, the quarterly table and the CSV files.  
   Until Alex answers: remove it only from the switch, because that is what the screenshot shows.

## Suggested order of work

1. **Quick changes first:** tasks 1, 2, 4 and 6 in MacroPulse, then tasks 7 to 12 in Stock Analyzer.
2. **The screener table next:** tasks 13 to 16 together, because they all change the same table.
3. **The two big ones last:** task 5, then task 3. The score in task 3 uses the earnings data from task 5.

## MacroPulse (tasks 1 to 6)

### 1. Remove the “Earnings revision index” card

> **Alex said (04:31 PM):** “remove this”

**Where:** Overview page, in the row of four cards below the score.

**What it means:** Delete the small card that shows 0.0%, the 4-week average, Revised up and Revised down.

**What to do:**

- Delete this card only. Keep the other three: 10-year real yield, CPI inflation and Global real M2.
- Spread the three cards evenly so there is no empty space.

**Good to know:**

- The big “Earnings revisions” chart lower on the page is a different item. See task 5.

**Code:** `src/components/regime-hero.tsx`  
**Screenshot:** `Screenshot 2026-12-28 172400.png`

### 2. Remove the whole market price row

> **Alex said (04:32 PM):** “remove these” (about EUR/USD, USD/JPY and USD/CNY)
>
> **Alex said (04:32 PM):** “add the dxy instead”
>
> **Alex said (04:34 PM):** “remove this whole row” (with a picture of the full row)

**Where:** Overview page, the strip at the very top.

**What it means:** The first two messages ask to replace the three currency pairs with DXY. Two minutes later, Alex asked to remove the full row, so follow the last message. DXY is the US Dollar Index: one number that shows how strong the dollar is against other major currencies.

**What to do:**

- Remove the full row: S&P 500, VIX, 10Y nominal, HYG credit, TIP real bond, EUR/USD, USD/JPY and USD/CNY.
- Ask Alex if DXY should still be shown somewhere (question 1).

**Good to know:**

- Remove only the display. The app still needs the currency rates in the background to calculate Global real M2 in dollars.

**Code:** `src/components/regime-hero.tsx`, `src/components/dashboard-shell.tsx`  
**Screenshot:** `Screenshot 2026-12-28 172434.png`, `tg_image_471995954.png`

### 3. Score the macro numbers against history since 1997

> **Alex said (04:35 PM):** “make sure these summary numbers take into account the whole history from 1997 to latest  
> not just randomly assign numbers, but consider the history vs now”

**Where:** Overview page, the “Composite macro regime” card: the total (58) and its four parts (57, 57, 56 and 62).

**What it means:** Each score should show how today compares with all the data since 1997. For example, the high-yield spread (the extra interest risky companies pay) was 3.55% on 23 December 2026. It was higher than that on about 72% of days since 1997, so things are calmer now than in most of that time. The scores should come from comparisons like this.

**What to do:**

- Load the missing old data first (see the table).
- Compare each of today’s values with its own history, and turn the result into a score from 0 to 100.
- Combine the four parts into the total, as the app does now (35%, 25%, 25% and 15%).

| Data | Oldest date on this PC | What is needed |
|---|---|---|
| High-yield spread | 1997 | Nothing. It is ready. |
| Fed funds rate, CPI, core PCE | 2006 | Sync again. The code already asks for data from 1997. |
| Global real M2 | 2006 | Sync again. China’s data only starts in December 1998. |
| 10-year real yield | 2006 | Sync again. Official data only starts in 2003. The code has an estimate for older years. |
| Earnings revisions | 23 December 2026 | Only one day is saved, so there is no history to compare with. See task 5. |

**Good to know:**

- The scores are not random today, but they use fixed limits written in the code. For example, a high-yield spread of 3.40% always gets 82 points, before it is mixed with the real yield points. The code does not compare them with past data, so Alex is right that history is not used.
- The table shows the database on this PC. The online version may have different data.
- Some of this data can never go back to 1997 (question 2).

**Code:** `src/lib/engine/regime-scorer.ts`, `src/lib/engine/pipeline.ts`  
**Screenshot:** `Screenshot 2026-12-28 172446.png`

### 4. Remove the “10Y breakeven” button, but keep the line

> **Alex said (04:39 PM):** “keep this but remove the button itself as the button is not needed to toggle it on off since there is already another label”

**Where:** Overview page, the “Inflation and Fed policy” chart.

**What it means:** “10Y breakeven” is written twice: once as a label with a green line, and once as a blue button. Keep the label and the line on the chart. Remove the blue button.

**What to do:**

- Remove the blue button.
- Always draw the 10Y breakeven line.

**Good to know:**

- Clicking the label should already hide or show the line. Test this in the app before you remove the button.
- The “Stress levels” and “Baa spread (1997+)” buttons on another chart look the same. Alex did not mention them, so leave them.

**Code:** `src/components/charts/macro-charts.tsx`  
**Screenshot:** `Screenshot 2026-12-28 172507.png`

### 5. Redo the “Earnings revisions” chart with all S&P 500 companies, or remove it

> **Alex said (04:41 PM):** “its useful if done right or else better to remove. try to see if you can do it right on the snp500 companies organized by secrtors”

**Where:** Overview page, the “Earnings revisions” chart.

**What it means:** An earnings revision is when analysts change their profit forecast for a company. Alex likes the idea, but the chart is not good enough now. It should cover the S&P 500 companies, grouped by sector. If that cannot be done well, remove the chart.

**What to do:**

- Get the full list of S&P 500 companies, with the sector of each one.
- Test if the current data source (Nasdaq) can reliably give revisions for about 500 companies.
- If yes, rebuild the chart by sector with all of them.
- If no, remove the chart and tell Alex why.

**Good to know:**

- Today the chart uses only 44 companies, 4 in each sector. So a bar can only show 0%, 25%, 50%, 75% or 100%, up or down.
- This data is also 25% of the score in task 3 (question 3).
- The daily update for this data is limited to 60 seconds. About 500 companies may need longer.

**Code:** `src/lib/ingestors/eri.ts`, `src/components/charts/macro-charts.tsx`  
**Screenshot:** `Screenshot 2026-12-28 172529.png`

### 6. Remove “Charts” from the side menu

> **Alex said (04:44 PM):** “remove these chart section from nav bar as it already exists in overview”

**Where:** The menu on the left side.

**What it means:** The same four charts are already on the Overview page, so the menu does not need a Charts section.

**What to do:**

- Remove “Charts” and the four links under it: Real yield & HY, Inflation & Fed, Earnings revisions and Global real M2.
- Remove “Charts” from the bottom menu on phones too.
- Keep the four charts on the Overview page.

**Good to know:**

- “Chart section” could also mean only the four links, not the word “Charts” itself (question 4).
- Other links also open the Charts page: “Chart” on the cards, and “Open workspace” above the charts. Make them go to the chart on Overview, or remove them.

**Code:** `src/components/dashboard-shell.tsx`  
**Screenshot:** `Screenshot 2026-12-28 172609.png`

## Stock Analyzer (tasks 7 to 16)

### 7. Remove the EPS option

> **Alex said (04:49 PM):** “remove eps from stock analyzer”

**Where:** The bar at the top of the page, the “Profit” switch (EPS or Net income).

**What it means:** EPS means earnings per share: the profit divided by the number of shares. Alex does not want this option, so the app should use net income.

**What to do:**

- Remove EPS. Only “Net income” is left then, so the whole “Profit” switch can go.
- Use net income for the Cheap or Over-hyped result, the charts and the yearly table.
- Ignore the old choice saved in the browser. If not, returning visitors may stay on EPS.

**Good to know:**

- EPS is the default now. After this change, the Cheap or Over-hyped result may change for some stocks. Tell Alex to expect this.
- The yearly table already has a Net income column. After this change it would show Net income twice, so remove one.
- EPS also appears in other places in the app (question 5).

**Code:** `public/index.html`, `public/app.js`  
**Screenshot:** `Screenshot 2026-12-28 172630.png`

### 8. Remove the Exchange filter

> **Alex said (04:50 PM):** “remove this exchange bit”

**Where:** The bar at the top of the page, the “Exchange” buttons: All, NASDAQ, NYSE, AMEX, OTC, TSE and KRX.

**What it means:** Remove these buttons. The stock search should always look in every exchange.

**What to do:**

- Remove the Exchange buttons.
- Always use “All”, and ignore the old choice saved in the browser. If not, someone who picked TSE before stays stuck on TSE.

**Good to know:**

- The Market Screener tab has its own Exchange filter and Exchange column. The screenshot does not show them, so leave them.
- Today the top buttons also change the screener’s Exchange filter. After this change, that filter should work alone and start on “All exchanges”.

**Code:** `public/index.html`, `public/app.js`  
**Screenshot:** `Screenshot 2026-12-28 172630.png`

### 9. Remove the “Price performance” and “Net profit” card

> **Alex said (04:53 PM):** “remove this bit from overview section”

**Where:** Overview tab, the last of the key figure cards.

**What it means:** Delete the card that shows the 1Y, 5Y and 10Y percentages for price and net profit.

**What to do:**

- Delete the whole card, both the top and bottom half.
- Keep the other seven cards and close the empty space.

**Code:** `public/app.js`  
**Screenshot:** `Screenshot 2026-12-28 172640.png`

### 10. Move “All-time net income vs stock gain” higher

> **Alex said (04:54 PM):** “move this section above "Yearly stock gain vs profit growth" section”

**Where:** Overview tab.

**What it means:** Only the position changes. Nothing is removed.

**What to do:** Put the Overview tab in this order:

1. Cheap or Over-hyped result
2. Key figure cards
3. **All-time net income vs stock gain** (moved up)
4. Yearly stock gain vs profit growth, beside 10-year moving averages
5. Company profile

**Code:** `public/index.html`  
**Screenshot:** `Screenshot 2026-12-28 172640.png`

### 11. Remove Market cap and Enterprise value from “Capital structure”

> **Alex said (05:01 PM):** “remove marketcap and enterprise value from this graph of capital structure”

**Where:** Financials & Health tab, the “Capital structure” graph.

**What it means:** The graph should show only Total debt and Cash & ST inv. (cash and short-term investments).

**What to do:**

- Remove the Market cap and Enterprise value bars.
- Remove their two boxes under the graph too.
- Change the small text under the title. It still says “Market cap, debt, cash & enterprise value”.

**Good to know:**

- In the screenshot, the two removed bars are more than 15 times bigger than the others. Without them, debt and cash are easy to compare.

**Code:** `public/app.js`, `public/index.html`  
**Screenshot:** `Screenshot 2026-12-28 172650.png`

### 12. Remove the “Revenue to profit conversion” graph

> **Alex said (05:03 PM):** “remove this graph from financial and health”

**Where:** Financials & Health tab.

**What it means:** Delete the full graph with the Revenue, COGS, Gross profit, Op. income and Net income bars.

**What to do:**

- Remove the graph and its title.
- “Growth & profitability” sits beside it. Let that graph use the full width.

**Code:** `public/index.html`, `public/app.js`  
**Screenshot:** `Screenshot 2026-12-28 172658.png`

### 13. Remove the “EPS growth + dividend yield − price growth” column

> **Alex said (05:16 PM):** “remove this column from screener section”

**Where:** Market Screener tab, in the table.

**What it means:** Delete the column that shows values like +64.4 pts.

**What to do:**

- Remove the column from the table.
- Remove it from the “Sort by” list, the help text under the table and the CSV export too.

**Good to know:**

- The column beside it, “(Net income growth + net dividends) ÷ stock gain”, looks similar. Keep that one.

**Code:** `public/app.js`, `public/index.html`  
**Screenshot:** `Screenshot 2026-12-28 172719.png`

### 14. Remove the “Since-listing gain” column

> **Alex said (05:16 PM):** “remove this from the screener”

**Where:** Market Screener tab, in the table.

**What it means:** Delete this column as well.

**What to do:**

- Remove it from the same places as task 13: the table, the “Sort by” list, the help text and the CSV export.

**Good to know:**

- Two similar items must stay: the “All-time stock gain” column in the same table, and “Since listing (price)” on the Overview tab.

**Code:** `public/app.js`, `public/index.html`  
**Screenshot:** `Screenshot 2026-12-28 172719.png`

### 15. Make the columns draggable, left and right

> **Alex said (05:17 PM):** “allow me to also drag and move the columns left and right”

**Where:** Market Screener tab, in the table.

**What it means:** Alex wants to change the order of the columns with the mouse. For example, drag “Price” next to “Company”.

**What to do:**

- Make each column header draggable to the left or right.
- Move the header and all the values under it together.

**Good to know:**

- Clicking a header sorts the table today. Dragging must not sort it by mistake.
- Suggestion: save the new order in the browser, so it is still there after a refresh.

**Code:** `public/app.js`, `public/js/table-sort.js`  
**Screenshot:** `Screenshot 2026-12-28 172719.png`

### 16. Add a way to show or hide any column

> **Alex said (05:17 PM):** “allow me to also filter whatever column i want to turn on/off”

**Where:** Market Screener tab, in the table.

**What it means:** “Filter” here means choosing which columns to see. Alex wants to turn each column on or off.

**What to do:**

- Add a “Columns” button that opens a list of checkboxes, one for each column.
- Ticked means the column is visible. Unticked means it is hidden.

**Good to know:**

- The code finds some columns by a fixed position number. Tasks 13 to 16 all change the positions, so change the code to find columns by name first.
- Suggestion: save the choice in the browser, and always keep “Company” visible so each row has a name.

**Code:** `public/app.js`, `public/js/table-sort.js`  
**Screenshot:** `Screenshot 2026-12-28 172724.png`
