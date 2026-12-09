import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { sendChatMessage } from '../api/chatbot.js';
import { Button } from './Button.jsx';
import { Icon } from './Icon.jsx';
import { Input } from './Input.jsx';
import { Message } from './Message.jsx';
import { Spinner } from './Spinner.jsx';
import styles from './ChatWidget.module.css';

const ENTRY_PATHS = ['/', '/login', '/register'];

// Only the kind of page is sent to the assistant, never the address, so it knows which buttons are on the screen
function pageKind(pathname) {
    if (ENTRY_PATHS.includes(pathname)) return 'home';
    if (pathname === '/items' || pathname.startsWith('/categories/')) return 'catalog';
    if (/^\/items\/[^/]+\/?$/.test(pathname)) return 'item';
    return 'other';
}

// The entry page stacks the welcome screen, the login card and the guest catalog.
// The chat waits until the guest catalog heading reaches the middle of the screen.
function useGuestCatalogInView(enabled) {
    const [inView, setInView] = useState(false);
    useEffect(() => {
        if (!enabled) return undefined;
        function check() {
            const intro = document.getElementById('guest-intro');
            setInView(Boolean(intro) && intro.getBoundingClientRect().top < window.innerHeight / 2);
        }
        check();
        window.addEventListener('scroll', check, { passive: true });
        window.addEventListener('resize', check);
        return () => {
            window.removeEventListener('scroll', check);
            window.removeEventListener('resize', check);
        };
    }, [enabled]);
    return inView;
}

// A friendly robot face in the site colors: cream head, black visor, amber eyes and ears.
function RobotAvatar({ size = 40 }) {
    return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
            <rect className={styles.accent} x="24" y="46" width="16" height="5" rx="2" />
            <rect className={styles.shell} x="16" y="50" width="32" height="12" rx="6" />
            <rect className={styles.visor} x="27" y="54" width="10" height="4" rx="1.5" />
            <circle className={styles.accent} cx="12" cy="29" r="6" />
            <circle className={styles.accent} cx="52" cy="29" r="6" />
            <rect className={styles.shell} x="13" y="10" width="38" height="37" rx="17" />
            <path className={styles.shine} d="M20 16c3-3 8-4 12-4" />
            <rect className={styles.visor} x="18" y="19" width="28" height="21" rx="10" />
            <circle className={`${styles.glow} ${styles.eye}`} cx="26" cy="28" r="3.4" />
            <circle className={`${styles.glow} ${styles.eye}`} cx="38" cy="28" r="3.4" />
            <circle className={styles.sparkle} cx="27.2" cy="26.8" r="1" />
            <circle className={styles.sparkle} cx="39.2" cy="26.8" r="1" />
            <path className={styles.smile} d="M28 34c2.4 2 5.6 2 8 0" />
        </svg>
    );
}

// Floating help chat. Guests and every role can ask where to find things in the app.
export function ChatWidget() {
    const { pathname } = useLocation();
    const onEntryPage = ENTRY_PATHS.includes(pathname);
    const catalogInView = useGuestCatalogInView(onEntryPage);
    const [open, setOpen] = useState(false);
    const [messages, setMessages] = useState([]);
    const [draft, setDraft] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState('');
    const [slow, setSlow] = useState(false);

    const listRef = useRef(null);

    // a slow computer can need a minute for the first answer, so after 15 seconds the label says it is still coming
    useEffect(() => {
        if (!sending) return undefined;
        const timer = setTimeout(() => setSlow(true), 15000);
        return () => clearTimeout(timer);
    }, [sending]);

    // keep the newest words in view while the answer is being written
    useEffect(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    }, [messages]);

    if (onEntryPage && !catalogInView) return null;

    const answering = messages.at(-1)?.role === 'assistant';

    async function handleSend(event) {
        event.preventDefault();
        const text = draft.trim();
        if (!text || sending) return;

        const withQuestion = [...messages, { role: 'user', content: text }];
        setMessages(withQuestion);
        setDraft('');
        setError('');
        setSlow(false);
        setSending(true);
        let answer = '';
        try {
            // the server accepts at most 20 messages, so only the latest part of a long chat is sent.
            // the answer arrives in pieces, and each piece is shown right away
            await sendChatMessage(withQuestion.slice(-20), pageKind(pathname), piece => {
                answer += piece;
                setMessages([...withQuestion, { role: 'assistant', content: answer }]);
            });
            if (!answer.trim()) throw new Error('The assistant did not answer. Please try again.');
        } catch (err) {
            setError(err.message);
            // nothing arrived: put the question back so the user can try again
            if (!answer.trim()) {
                setMessages(messages);
                setDraft(text);
            }
        } finally {
            setSending(false);
        }
    }

    return (
        <>
        {/* empty room at the end of the page, so the last buttons (like Next) can scroll above the robot */}
        <div className={styles.spacer} aria-hidden="true" />
        <div className={styles.widget}>
            {open && (
                <section className={styles.panel} aria-label="Help assistant">
                    <header className={styles.header}>
                        <span className={styles.avatar}><RobotAvatar size={32} /></span>
                        <h2>Help assistant</h2>
                        <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label="Close chat">
                            <Icon name="close" />
                        </button>
                    </header>
                    {/* aria-busy: screen readers wait for the whole answer instead of reading every piece */}
                    <div ref={listRef} className={styles.messages} aria-live="polite" aria-busy={sending}>
                        {messages.length === 0 && <p className={styles.hint}>Hi! How can I help you today?</p>}
                        {messages.map((message, index) => (
                            <p key={index} className={message.role === 'user' ? styles.user : styles.bot}>{message.content}</p>
                        ))}
                        {sending && !answering && <Spinner label={slow ? 'Still thinking… the first answer can take up to a minute.' : 'Thinking…'} />}
                    </div>
                    <form className={styles.form} onSubmit={handleSend}>
                        <Message type="error">{error}</Message>
                        <div className={styles.row}>
                            <Input
                                value={draft}
                                onChange={(event) => setDraft(event.target.value)}
                                placeholder="Type your question"
                                maxLength={2000}
                                aria-label="Your question"
                            />
                            <Button type="submit" size="small" pending={sending} disabled={!draft.trim()}>Send</Button>
                        </div>
                    </form>
                </section>
            )}
            <button
                type="button"
                className={styles.toggle}
                onClick={() => setOpen(!open)}
                aria-expanded={open}
                aria-label={open ? 'Close help chat' : 'Need help? Chat with the help assistant'}
                title={open ? 'Close help' : 'Need help?'}
            >
                <RobotAvatar size={52} />
            </button>
        </div>
        </>
    );
}
