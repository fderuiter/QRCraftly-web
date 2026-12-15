import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SocialInput } from './SocialInput';
import { type SocialData, SocialPlatform } from '@/packages/qr-payload/core';
import { axe } from '../../../tests/utils/axe';

describe('SocialInput', () => {
  const mockOnChange = vi.fn();
  const defaultData: SocialData = { platform: SocialPlatform.INSTAGRAM, handle: '' };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders correctly with default data', () => {
    render(<SocialInput data={defaultData} onChange={mockOnChange} />);

    expect(screen.getByText('Social Media Profile')).toBeInTheDocument();

    const platformSelect = screen.getByLabelText('Platform') as HTMLSelectElement;
    expect(platformSelect).toBeInTheDocument();
    expect(platformSelect.value).toBe(SocialPlatform.INSTAGRAM);

    const handleInput = screen.getByLabelText('Username / Handle') as HTMLInputElement;
    expect(handleInput).toBeInTheDocument();
    expect(handleInput.value).toBe('');
  });

  it('calls onChange when platform is changed', () => {
    render(<SocialInput data={defaultData} onChange={mockOnChange} />);

    const platformSelect = screen.getByLabelText('Platform');

    fireEvent.change(platformSelect, { target: { value: SocialPlatform.TWITTER } });

    expect(mockOnChange).toHaveBeenCalledTimes(1);
    expect(mockOnChange).toHaveBeenCalledWith({ platform: SocialPlatform.TWITTER });
  });

  it('calls onChange when handle is changed', () => {
    render(<SocialInput data={defaultData} onChange={mockOnChange} />);

    const handleInput = screen.getByLabelText('Username / Handle');

    fireEvent.change(handleInput, { target: { value: 'johndoe' } });

    expect(mockOnChange).toHaveBeenCalledTimes(1);
    expect(mockOnChange).toHaveBeenCalledWith({ handle: 'johndoe' });
  });

  it('renders all platform options in the select dropdown', () => {
    render(<SocialInput data={defaultData} onChange={mockOnChange} />);

    const options = screen.getAllByRole('option') as HTMLOptionElement[];
    const optionValues = options.map((opt) => opt.value);

    expect(optionValues).toEqual([
      SocialPlatform.INSTAGRAM,
      SocialPlatform.TWITTER,
      SocialPlatform.TIKTOK,
      SocialPlatform.LINKEDIN,
      SocialPlatform.YOUTUBE,
      SocialPlatform.FACEBOOK,
      SocialPlatform.WHATSAPP,
      SocialPlatform.GITHUB,
      SocialPlatform.THREADS,
      SocialPlatform.BLUESKY,
      SocialPlatform.TELEGRAM,
    ]);
  });

  it('calls onChange when new platforms are selected', () => {
    render(<SocialInput data={defaultData} onChange={mockOnChange} />);

    const platformSelect = screen.getByLabelText('Platform');

    fireEvent.change(platformSelect, { target: { value: SocialPlatform.LINKEDIN } });
    expect(mockOnChange).toHaveBeenCalledWith({ platform: SocialPlatform.LINKEDIN });

    fireEvent.change(platformSelect, { target: { value: SocialPlatform.YOUTUBE } });
    expect(mockOnChange).toHaveBeenCalledWith({ platform: SocialPlatform.YOUTUBE });

    fireEvent.change(platformSelect, { target: { value: SocialPlatform.FACEBOOK } });
    expect(mockOnChange).toHaveBeenCalledWith({ platform: SocialPlatform.FACEBOOK });

    fireEvent.change(platformSelect, { target: { value: SocialPlatform.WHATSAPP } });
    expect(mockOnChange).toHaveBeenCalledWith({ platform: SocialPlatform.WHATSAPP });

    fireEvent.change(platformSelect, { target: { value: SocialPlatform.GITHUB } });
    expect(mockOnChange).toHaveBeenCalledWith({ platform: SocialPlatform.GITHUB });
  });

  it('populates initial values correctly', () => {
    const data: SocialData = { platform: SocialPlatform.TIKTOK, handle: 'myhandle123' };
    render(<SocialInput data={data} onChange={mockOnChange} />);

    const platformSelect = screen.getByLabelText('Platform') as HTMLSelectElement;
    expect(platformSelect.value).toBe(SocialPlatform.TIKTOK);

    const handleInput = screen.getByLabelText('Username / Handle') as HTMLInputElement;
    expect(handleInput.value).toBe('myhandle123');
  });

  it('does not render pre-filled message field for non-WhatsApp platforms', () => {
    render(<SocialInput data={defaultData} onChange={mockOnChange} />);
    expect(screen.queryByLabelText(/Pre-filled Message/i)).not.toBeInTheDocument();
  });

  it('renders Phone Number tel input and multi-line TextAreaField for WhatsApp platform with character count and passes axe accessibility check', async () => {
    const whatsappData: SocialData = {
      platform: SocialPlatform.WHATSAPP,
      handle: '15551234567',
      message: 'Hello\nWorld',
    };
    const { container } = render(<SocialInput data={whatsappData} onChange={mockOnChange} />);

    const phoneInput = screen.getByLabelText('Phone Number');
    expect(phoneInput).toBeInTheDocument();
    expect(phoneInput).toHaveAttribute('type', 'tel');
    expect(phoneInput).toHaveAttribute('placeholder', '+1 (555) 123-4567 or wa.me/15551234567');
    expect(phoneInput).toHaveAttribute('maxLength', '256');
    expect(phoneInput).toHaveValue('15551234567');
    expect(screen.queryByLabelText('Username / Handle')).not.toBeInTheDocument();

    const messageInput = screen.getByLabelText(/Pre-filled Message/i) as HTMLTextAreaElement;
    expect(messageInput).toBeInTheDocument();
    expect(messageInput.tagName.toLowerCase()).toBe('textarea');
    expect(messageInput.value).toBe('Hello\nWorld');
    expect(messageInput.getAttribute('maxLength')).toBe('256');

    // Verify character count is displayed (11 / 256) for both phone and message fields
    expect(screen.getAllByText('11 / 256')).toHaveLength(2);

    expect(await axe(container)).toHaveNoViolations();
  });

  it('calls onChange when WhatsApp pre-filled message changes', () => {
    const whatsappData: SocialData = {
      platform: SocialPlatform.WHATSAPP,
      handle: '15551234567',
      message: '',
    };
    render(<SocialInput data={whatsappData} onChange={mockOnChange} />);

    const messageInput = screen.getByLabelText(/Pre-filled Message/i);
    fireEvent.change(messageInput, { target: { value: 'Inquiry about service:\nLine 1\nLine 2' } });

    expect(mockOnChange).toHaveBeenCalledTimes(1);
    expect(mockOnChange).toHaveBeenCalledWith({ message: 'Inquiry about service:\nLine 1\nLine 2' });
  });

  it('configures YouTube input label, placeholder, maxLength, and passes axe accessibility check', async () => {
    const youtubeData: SocialData = {
      platform: SocialPlatform.YOUTUBE,
      handle: '',
    };
    const { container } = render(<SocialInput data={youtubeData} onChange={mockOnChange} />);

    const handleInput = (await screen.findByLabelText('Username / Channel / Video Link')) as HTMLInputElement;
    expect(handleInput).toBeInTheDocument();
    expect(handleInput.getAttribute('placeholder')).toBe('@channel, video link, or channel ID');
    expect(handleInput.getAttribute('maxLength')).toBe('256');

    expect(await axe(container)).toHaveNoViolations();
  });

  it('allows up to 256 characters and mentions profile links in placeholders for non-YouTube platforms', () => {
    render(<SocialInput data={{ platform: SocialPlatform.LINKEDIN, handle: '' }} onChange={mockOnChange} />);

    const handleInput = screen.getByLabelText('Username / Handle');
    expect(handleInput).toHaveAttribute('maxLength', '256');
    expect(handleInput).toHaveAttribute('placeholder', '@username or profile link');
  });

  it('shows inline validation errors only after blur and passes axe accessibility check', async () => {
    const mismatched: SocialData = {
      platform: SocialPlatform.INSTAGRAM,
      handle: 'https://linkedin.com/company/acme',
    };
    const { container, rerender } = render(<SocialInput data={mismatched} onChange={mockOnChange} />);

    const handleInput = screen.getByLabelText('Username / Handle');
    // Before blur, no premature alert should be rendered while typing.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.blur(handleInput);
    expect(screen.getByRole('alert')).toHaveTextContent(/not on instagram\.com/i);
    expect(await axe(container)).toHaveNoViolations();

    // Switching to LinkedIn resolves the mismatch and clears the error.
    rerender(
      <SocialInput
        data={{ platform: SocialPlatform.LINKEDIN, handle: 'https://linkedin.com/company/acme' }}
        onChange={mockOnChange}
      />
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows an error on blur for unsafe URL schemes', () => {
    render(
      <SocialInput
        data={{ platform: SocialPlatform.GITHUB, handle: 'javascript:alert(1)' }}
        onChange={mockOnChange}
      />
    );

    const handleInput = screen.getByLabelText('Username / Handle');
    fireEvent.blur(handleInput);
    expect(screen.getByRole('alert')).toHaveTextContent(/unsafe url scheme/i);
  });

  it.each([
    ['https://github.com/fderuiter', SocialPlatform.GITHUB],
    ['https://www.linkedin.com/in/jane-doe', SocialPlatform.LINKEDIN],
    ['https://threads.net/@jane', SocialPlatform.THREADS],
    ['https://bsky.app/profile/alice.bsky.social', SocialPlatform.BLUESKY],
    ['https://t.me/mychannel', SocialPlatform.TELEGRAM],
    ['wa.me/15551234567', SocialPlatform.WHATSAPP],
  ] as const)('auto-switches platform on paste for %s without host-mismatch error', (pastedUrl, expectedPlatform) => {
    let state: SocialData = { platform: SocialPlatform.INSTAGRAM, handle: '' };
    const onChange = vi.fn((updates: Partial<SocialData>) => {
      state = { ...state, ...updates };
    });

    const { rerender } = render(<SocialInput data={state} onChange={onChange} />);
    const handleInput = screen.getByLabelText('Username / Handle');

    fireEvent.paste(handleInput, {
      clipboardData: {
        getData: () => pastedUrl,
      },
    });

    expect(onChange).toHaveBeenCalledWith({ platform: expectedPlatform, handle: pastedUrl });
    rerender(<SocialInput data={state} onChange={onChange} />);

    // Blurring immediately after auto-switch produces zero host-mismatch errors
    const nextInput = screen.getByLabelText(expectedPlatform === SocialPlatform.WHATSAPP ? 'Phone Number' : 'Username / Handle');
    fireEvent.blur(nextInput);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not auto-switch on unknown or unsafe pasted URLs', () => {
    render(<SocialInput data={defaultData} onChange={mockOnChange} />);
    const handleInput = screen.getByLabelText('Username / Handle');

    fireEvent.paste(handleInput, {
      clipboardData: { getData: () => 'https://example.com/user' },
    });
    expect(mockOnChange).not.toHaveBeenCalled();

    fireEvent.paste(handleInput, {
      clipboardData: { getData: () => 'javascript:alert(1)' },
    });
    expect(mockOnChange).not.toHaveBeenCalled();
  });

  it('auto-switches platform when a full profile URL is entered via change event', () => {
    render(<SocialInput data={defaultData} onChange={mockOnChange} />);
    const handleInput = screen.getByLabelText('Username / Handle');

    fireEvent.change(handleInput, { target: { value: 'https://bsky.app/profile/alice.bsky.social' } });

    expect(mockOnChange).toHaveBeenCalledWith({
      platform: SocialPlatform.BLUESKY,
      handle: 'https://bsky.app/profile/alice.bsky.social',
    });
  });
});
