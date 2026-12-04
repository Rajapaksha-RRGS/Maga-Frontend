import { useLocation } from 'react-router-dom';
import AiChatWorkspace from '../features/ai/components/AiChatWorkspace';

export default function AiAssistantPage() {
  const location = useLocation();
  const isSuperAdmin = location.pathname.startsWith('/super-admin');

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col">
      <AiChatWorkspace
        variant="page"
        theme={isSuperAdmin ? 'super_admin' : 'admin'}
      />
    </div>
  );
}
