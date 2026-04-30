const express = require('express');
const { chromium } = require('playwright');
const fs = require('fs');

const app = express();
app.use(express.json());
app.use(express.static('public'));

let browserInstance = null;
let pageInstance = null;

async function resetSession() {
    try {
        if (browserInstance) {
            await browserInstance.close();
        }
    } catch {}
    browserInstance = null;
    pageInstance = null;
}

app.post('/send-code', async (req, res) => {
    const { phone } = req.body;

    try {
        await resetSession();

        browserInstance = await chromium.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });

        const context = await browserInstance.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            viewport: { width: 1280, height: 720 }
        });

        pageInstance = await context.newPage();

        // 1. Завантажуємо сторінку
        console.log('Відкриваємо Telegram Web...');
        await pageInstance.goto('https://web.telegram.org/a/', {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        });

        // 2. Чекаємо появи кнопки "LOG IN BY PHONE NUMBER" в DOM
        console.log('Чекаємо кнопку LOG IN BY PHONE NUMBER...');
        await pageInstance.waitForFunction(() => {
            const all = Array.from(document.querySelectorAll('a, button'));
            return all.some(el =>
                el.textContent.trim().toLowerCase() === 'log in by phone number'
            );
        }, { timeout: 30000 });

        console.log('Кнопка знайдена в DOM');

        await pageInstance.waitForTimeout(1000);

        // Дебаг скріншот 1
        const debug1 = await pageInstance.screenshot({ encoding: 'base64' });
        fs.writeFileSync('public/debug1.png', Buffer.from(debug1, 'base64'));
        console.log('debug1.png збережено');

        // 3. Справжній Playwright клік (не evaluate) — Telegram реагує тільки на нього
        console.log('Клікаємо LOG IN BY PHONE NUMBER...');
        await pageInstance.click('a:has-text("LOG IN BY PHONE NUMBER"), button:has-text("LOG IN BY PHONE NUMBER"), a:has-text("Log in by phone number"), button:has-text("Log in by phone number")', {
            timeout: 10000
        });

        console.log('Клік виконано');
        await pageInstance.waitForTimeout(3000);

        // Дебаг скріншот 2
        const debug2 = await pageInstance.screenshot({ encoding: 'base64' });
        fs.writeFileSync('public/debug2.png', Buffer.from(debug2, 'base64'));
        console.log('debug2.png збережено');

        // 4. Шукаємо поле вводу телефону
        console.log('Шукаємо поле вводу телефону...');
        let telInput = null;

        const selectors = [
            'input[type="tel"]',
            'input[id*="phone"]',
            'input[name*="phone"]',
            'input[placeholder*="phone" i]',
            'input[placeholder*="номер" i]',
            '.phone-number-input input',
            '.input-group input',
            '.form-control input',
            'input',
        ];

        for (const sel of selectors) {
            try {
                await pageInstance.waitForSelector(sel, { timeout: 5000, state: 'visible' });
                const found = await pageInstance.$(sel);
                if (found) {
                    telInput = found;
                    console.log('Знайдено поле за селектором:', sel);
                    break;
                }
            } catch {
                console.log('Не знайдено:', sel);
            }
        }

        if (!telInput) {
            const debug3 = await pageInstance.screenshot({ encoding: 'base64' });
            fs.writeFileSync('public/debug3.png', Buffer.from(debug3, 'base64'));
            console.log('debug3.png збережено');

            const allInputs = await pageInstance.$$('input');
            console.log('Всього inputs:', allInputs.length);
            for (const inp of allInputs) {
                const type = await inp.getAttribute('type');
                const placeholder = await inp.getAttribute('placeholder');
                const id = await inp.getAttribute('id');
                const name = await inp.getAttribute('name');
                console.log('Input:', { type, placeholder, id, name });
            }

            throw new Error('Поле вводу телефону не знайдено. Перевір debug скріншоти.');
        }

        // 5. Вводимо номер телефону
        await telInput.scrollIntoViewIfNeeded();
        await telInput.click({ delay: 100 });
        await pageInstance.waitForTimeout(500);

        await pageInstance.keyboard.press('Control+A');
        await pageInstance.waitForTimeout(200);
        await pageInstance.keyboard.press('Delete');
        await pageInstance.waitForTimeout(300);

        let phoneToType = phone.replace(/\D/g, '');
        if (!phoneToType.startsWith('380')) {
            phoneToType = '380' + phoneToType;
        }

        console.log('Вводимо номер:', phoneToType);
        await telInput.type(phoneToType, { delay: 150 });
        await pageInstance.waitForTimeout(1000);

        const screenshotBefore = await pageInstance.screenshot({ encoding: 'base64' });
        fs.writeFileSync('public/before.png', Buffer.from(screenshotBefore, 'base64'));
        console.log('before.png збережено');

        // 6. Натискаємо NEXT
        try {
            await pageInstance.waitForSelector('button[type="submit"]:not([disabled])', { timeout: 6000 });
            await pageInstance.click('button[type="submit"]');
            console.log('Натиснуто button[type="submit"]');
        } catch {
            console.log('Submit кнопка не знайдена, пробуємо через evaluate...');
            await pageInstance.evaluate(() => {
                const btn = document.querySelector('button[type="submit"]');
                if (btn) btn.click();
            });
        }

        await pageInstance.waitForTimeout(4000);

        const screenshot = await pageInstance.screenshot({ encoding: 'base64' });
        res.json({ success: true, screenshot, screenshotBefore });

    } catch (error) {
        console.error('Помилка send-code:', error.message);

        try {
            if (pageInstance) {
                const errShot = await pageInstance.screenshot({ encoding: 'base64' });
                fs.writeFileSync('public/error.png', Buffer.from(errShot, 'base64'));
                console.log('error.png збережено');
            }
        } catch (e) {
            console.log('Не вдалось зберегти error.png:', e.message);
        }

        res.json({ success: false, error: error.message });
    }
});

app.post('/verify-code', async (req, res) => {
    const { code } = req.body;

    try {
        if (!pageInstance) {
            return res.json({ success: false, error: 'Сесія не знайдена. Почніть спочатку.' });
        }

        await pageInstance.waitForTimeout(2000);

        let codeInput = null;

        const codeSelectors = [
            'input[type="text"]',
            'input[type="number"]',
            'input[autocomplete="one-time-code"]',
            'input[placeholder*="code" i]',
            'input[placeholder*="код" i]',
            '.code-input input',
            'input',
        ];

        for (const sel of codeSelectors) {
            try {
                await pageInstance.waitForSelector(sel, { timeout: 3000, state: 'visible' });
                const found = await pageInstance.$(sel);
                if (found) {
                    codeInput = found;
                    console.log('Поле коду знайдено:', sel);
                    break;
                }
            } catch {
                // продовжуємо
            }
        }

        if (codeInput) {
            await codeInput.click({ delay: 100 });
            await pageInstance.waitForTimeout(300);
        } else {
            console.log('Поле коду не знайдено, друкуємо без фокусу...');
        }

        for (const char of code) {
            await pageInstance.keyboard.type(char);
            await pageInstance.waitForTimeout(150 + Math.random() * 100);
        }

        await pageInstance.waitForTimeout(3000);

        const screenshot = await pageInstance.screenshot({ encoding: 'base64' });
        fs.writeFileSync('public/after.png', Buffer.from(screenshot, 'base64'));
        console.log('after.png збережено');

        res.json({ success: true, screenshot });

    } catch (error) {
        console.error('Помилка verify-code:', error.message);

        try {
            if (pageInstance) {
                const errShot = await pageInstance.screenshot({ encoding: 'base64' });
                fs.writeFileSync('public/error_verify.png', Buffer.from(errShot, 'base64'));
            }
        } catch {}

        res.json({ success: false, error: error.message });
    }
});

app.listen(3000, () => {
    console.log('Сервер запущено на http://localhost:3000');
});
