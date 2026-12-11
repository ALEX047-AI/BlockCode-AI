/** Граница ошибок: сбой студии не роняет IDE. */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { CircleExclamationPoint, RefreshCw } from 'lucide-react';
import { Button, EmptyState } from '../ds';
import { i18n } from '../i18n';

interface Props {
  children: ReactNode;
  /** При смене ключа граница сбрасывается (например, при смене маршрута). */
  resetKey?: string;
}

interface State {
  error: Error | null;
  key?: string;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.key) return { error: null, key: props.resetKey };
    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Только тип и стек компонентов — без пользовательских данных.
    console.error('[BlockCode] сбой компонента:', error.name, info.componentStack?.split('\n')[1]?.trim());
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <EmptyState
        icon={CircleExclamationPoint}
        title={i18n.t('errors.boundaryTitle')}
        description={i18n.t('errors.boundaryDesc')}
        actions={
          <Button icon={RefreshCw} onClick={() => this.setState({ error: null })}>
            {i18n.t('common.retry')}
          </Button>
        }
      >
        <code className="bc-mono bc-faint" style={{ fontSize: 11 }}>{this.state.error.message}</code>
      </EmptyState>
    );
  }
}
