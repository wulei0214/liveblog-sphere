/**
 * 写作页入口（需 active 成员且有 publish_posts）
 */
import React from 'react';
import Navbar from '@/components/Navbar';
import Editor from './Editor';

const Create = () => (
  <>
    <Navbar />
    <Editor mode="create" />
  </>
);

export default Create;