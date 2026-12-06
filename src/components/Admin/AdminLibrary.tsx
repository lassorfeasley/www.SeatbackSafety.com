import { useNavigate } from 'react-router-dom';
import { LibraryPage } from '@/components/Library';

export const AdminLibrary: React.FC = () => {
  const navigate = useNavigate();

  return (
    <LibraryPage
      onNewCard={() => navigate('/admin/cards/new')}
      onSelectCard={(cardId, draft) => navigate(`/admin/cards/${cardId}${draft ? "/intake" : ""}`)}
    />
  );
};
