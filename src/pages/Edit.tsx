/**
 * 编辑页入口（与写作页共用 Editor，mode='edit'）
 */
import React from 'react';
import Navbar from '@/components/Navbar';
import Editor from './Editor';

const Edit = () => (
  <>
    <Navbar />
    <Editor mode="edit" />
  </>
);

export default Edit;