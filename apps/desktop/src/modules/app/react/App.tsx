import { Titlebar } from '@/components/layout/titlebar';
import { Workspace } from '@/components/layout/workspace';
import './App.css';

function App() {
    return (
        <div className="app-shell select-none cursor-default">
            <Titlebar />
            <main className="relative flex-1 overflow-auto h-full w-full">
                <Workspace />
            </main>
        </div>
    );
}

export default App;
